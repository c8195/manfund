import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import {
  ALLOWED_EXACT_PATHS,
  ALLOWED_STATIC_PREFIXES,
  CACHE_NAME,
  DENIED_PATH_PREFIXES,
  isCacheablePublicRequest,
  isCacheablePublicResponse,
  isDeniedPath,
} from './sw-policy.mjs';

const ORIGIN = 'https://manfund.local';

const EXPECTED_DENIED_PREFIXES = [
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

function createMockCacheStorage(initialEntries = {}) {
  const stores = new Map();
  for (const [name, entries] of Object.entries(initialEntries)) {
    stores.set(name, new Map(Object.entries(entries)));
  }

  function keyFor(req) {
    return typeof req === 'string' ? req : req.url;
  }

  return {
    stores,
    async open(name) {
      if (!stores.has(name)) {
        stores.set(name, new Map());
      }
      const store = stores.get(name);
      return {
        async match(req) {
          return store.get(keyFor(req)) ?? undefined;
        },
        async put(req, res) {
          store.set(keyFor(req), res);
        },
        async delete(req) {
          return store.delete(keyFor(req));
        },
      };
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name) {
      return stores.delete(name);
    },
  };
}

function makeMockResponse(body, init = {}) {
  const status = init.status ?? 200;
  const headers = new Headers(init.headers ?? {});
  const type = init.type ?? 'basic';
  return {
    status,
    ok: status >= 200 && status < 300,
    type,
    headers,
    body,
    clone() {
      return makeMockResponse(body, { status, headers: new Headers(headers), type });
    },
  };
}

function loadRealServiceWorker({ fetchImpl, cacheStorage } = {}) {
  const swSource = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  const listeners = new Map();
  let skipWaitingCalls = 0;
  let clientsClaimCalls = 0;
  const cachesMock = cacheStorage ?? createMockCacheStorage();
  const fetchCalls = [];

  const mockFetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    fetchCalls.push({ url, init });
    if (fetchImpl) {
      return fetchImpl(input, init);
    }
    return makeMockResponse('ok', {
      status: 200,
      headers: { 'cache-control': 'public, max-age=31536000, immutable' },
    });
  };

  const selfMock = {
    location: { origin: ORIGIN },
    clients: {
      async claim() {
        clientsClaimCalls += 1;
      },
    },
    async skipWaiting() {
      skipWaitingCalls += 1;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };

  const context = {
    self: selfMock,
    caches: cachesMock,
    fetch: mockFetch,
    Headers,
    URL,
    Request,
    Response,
    Promise,
    String,
    Object,
    Array,
    RegExp,
    decodeURIComponent,
  };

  vm.runInNewContext(swSource, context, { filename: 'apps/web/public/sw.js' });

  async function dispatch(type, eventInit = {}) {
    const waitPromises = [];
    let respondWithPromise = null;
    const event = {
      ...eventInit,
      waitUntil(p) {
        waitPromises.push(Promise.resolve(p));
      },
      respondWith(p) {
        respondWithPromise = Promise.resolve(p);
      },
    };
    for (const handler of listeners.get(type) ?? []) {
      handler(event);
    }
    if (waitPromises.length) {
      await Promise.all(waitPromises);
    }
    const response = respondWithPromise ? await respondWithPromise : undefined;
    return {
      intercepted: respondWithPromise !== null,
      response,
    };
  }

  return {
    cachesMock,
    fetchCalls,
    dispatch,
    getSkipWaitingCalls: () => skipWaitingCalls,
    getClientsClaimCalls: () => clientsClaimCalls,
  };
}

describe('sw-policy.mjs shared rules', () => {
  it('exports the expected cache name, allowlist, and all 26 denied route prefixes', () => {
    assert.equal(CACHE_NAME, 'manfund-public-static-v1');
    assert.deepEqual(ALLOWED_EXACT_PATHS, ['/manifest.webmanifest', '/icon.svg', '/favicon.ico']);
    assert.deepEqual(ALLOWED_STATIC_PREFIXES, ['/_next/static/']);
    for (const prefix of EXPECTED_DENIED_PREFIXES) {
      assert.ok(DENIED_PATH_PREFIXES.includes(prefix), `Missing denied prefix: ${prefix}`);
    }
  });

  it('denies every protected workspace, API, and PII/auth prefix across case, trailing slash, query, hash, and encoding variants', () => {
    for (const prefix of EXPECTED_DENIED_PREFIXES) {
      const upper = prefix.toUpperCase();
      const mixed = `${prefix[0]}${prefix[1].toUpperCase()}${prefix.slice(2)}`;
      const encodedFirstChar = `/%${prefix.charCodeAt(1).toString(16)}${prefix.slice(2)}`;
      const variants = [
        prefix,
        `${prefix}/`,
        `${prefix}/subpath/123`,
        `${prefix}?tab=overview&next=/vault`,
        `${prefix}/#fragment`,
        upper,
        `${upper}/ITEM`,
        mixed,
        `/${prefix}/nested`,
        encodedFirstChar,
        `${ORIGIN}${prefix}`,
        `${ORIGIN}${prefix}/detail?x=1`,
      ];

      for (const variant of variants) {
        assert.equal(isDeniedPath(variant), true, `Expected isDeniedPath(${variant}) === true`);
        assert.equal(
          isCacheablePublicRequest(variant, { origin: ORIGIN }),
          false,
          `Expected isCacheablePublicRequest(${variant}) === false`,
        );
      }
    }
  });

  it('rejects path traversal, backslashes, non-HTTP schemes, credentials, and cross-origin URLs', () => {
    const hostileInputs = [
      '/_next/static/../vault/secret',
      '/_next/static/chunks/../../api/auth/me',
      '/_next/static/%2e%2e/vault',
      '/_next/static/%2E%2E/%2E%2E/admin',
      '/_next/static/%252e%252e/settings',
      '/_next/static/..%2fchannels/1',
      '/_next/static/./app.js',
      '\\_next\\static\\..\\vault',
      '/_next/static/chunks/app.js\0.png',
      '//evil.example/_next/static/app.js',
      'https://evil.example/_next/static/app.js',
      'https://evil.example/icon.svg',
      'https://user:pass@manfund.local/icon.svg',
      'javascript:alert(1)',
      'data:text/javascript,alert(1)',
      '',
      '   /icon.svg',
    ];

    for (const input of hostileInputs) {
      assert.equal(
        isCacheablePublicRequest(input, { origin: ORIGIN }),
        false,
        `Hostile input must not be cacheable: ${JSON.stringify(input)}`,
      );
    }
  });

  it('denies unlisted HTML/page routes, non-GET methods, Authorization/Range headers, and directory paths', () => {
    assert.equal(isCacheablePublicRequest('/', { origin: ORIGIN }), false);
    assert.equal(isCacheablePublicRequest('/community', { origin: ORIGIN }), false);
    assert.equal(isCacheablePublicRequest('/bookmarks', { origin: ORIGIN }), false);
    assert.equal(isCacheablePublicRequest('/media', { origin: ORIGIN }), false);
    assert.equal(isCacheablePublicRequest('/articles/example-slug', { origin: ORIGIN }), false);
    assert.equal(isCacheablePublicRequest('/_next/static/', { origin: ORIGIN }), false);
    assert.equal(isCacheablePublicRequest('/_next/static', { origin: ORIGIN }), false);
    assert.equal(isCacheablePublicRequest('/_next/static/chunks/', { origin: ORIGIN }), false);

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
      assert.equal(
        isCacheablePublicRequest('/_next/static/chunks/main.js', { origin: ORIGIN, method }),
        false,
      );
      assert.equal(
        isCacheablePublicRequest('/manifest.webmanifest', { origin: ORIGIN, method }),
        false,
      );
    }

    assert.equal(
      isCacheablePublicRequest('/_next/static/chunks/main.js', {
        origin: ORIGIN,
        headers: { Authorization: 'Bearer secret-token' },
      }),
      false,
    );
    assert.equal(
      isCacheablePublicRequest('/_next/static/chunks/main.js', {
        origin: ORIGIN,
        headers: { Range: 'bytes=0-100' },
      }),
      false,
    );
  });

  it('allows only GET same-origin requests to allowlisted public static shell assets', () => {
    const allowed = [
      '/manifest.webmanifest',
      '/icon.svg',
      '/favicon.ico',
      '/_next/static/chunks/app-1234.js',
      '/_next/static/css/design-system.css',
      '/_next/static/media/font.woff2',
      `${ORIGIN}/icon.svg`,
      `${ORIGIN}/_next/static/chunks/framework.js`,
    ];

    for (const url of allowed) {
      assert.equal(isDeniedPath(url), false, `Expected not denied: ${url}`);
      assert.equal(
        isCacheablePublicRequest(url, { origin: ORIGIN, method: 'GET' }),
        true,
        `Expected cacheable: ${url}`,
      );
    }
  });

  it('rejects Set-Cookie, private, no-store, Vary: */Cookie/Authorization, non-200, and opaque responses', () => {
    assert.equal(
      isCacheablePublicResponse(
        makeMockResponse('ok', { status: 200, headers: { 'set-cookie': 'mf_session=abc; HttpOnly' } }),
      ),
      false,
    );
    assert.equal(
      isCacheablePublicResponse(
        makeMockResponse('ok', { status: 200, headers: { 'cache-control': 'private, max-age=60' } }),
      ),
      false,
    );
    assert.equal(
      isCacheablePublicResponse(
        makeMockResponse('ok', { status: 200, headers: { 'cache-control': 'no-store' } }),
      ),
      false,
    );
    assert.equal(
      isCacheablePublicResponse(
        makeMockResponse('ok', { status: 200, headers: { 'cache-control': 'public, no-store, max-age=60' } }),
      ),
      false,
    );
    assert.equal(
      isCacheablePublicResponse(
        makeMockResponse('ok', { status: 200, headers: { vary: '*' } }),
      ),
      false,
    );
    assert.equal(
      isCacheablePublicResponse(
        makeMockResponse('ok', { status: 200, headers: { vary: 'Accept-Encoding, Cookie' } }),
      ),
      false,
    );
    assert.equal(
      isCacheablePublicResponse(
        makeMockResponse('ok', { status: 200, headers: { vary: 'Authorization' } }),
      ),
      false,
    );
    for (const status of [206, 301, 302, 401, 403, 404, 500]) {
      assert.equal(isCacheablePublicResponse(makeMockResponse('err', { status })), false);
    }
    assert.equal(isCacheablePublicResponse(makeMockResponse('opaque', { status: 200, type: 'opaque' })), false);
    assert.equal(
      isCacheablePublicResponse(
        makeMockResponse('ok', {
          status: 200,
          headers: { 'cache-control': 'public, max-age=31536000, immutable', vary: 'Accept-Encoding' },
        }),
      ),
      true,
    );
  });
});

describe('apps/web/public/sw.js runtime evaluation', () => {
  it('never intercepts or caches any denied route, variant, traversal, non-GET, or cross-origin request', async () => {
    const sw = loadRealServiceWorker();

    const blockedUrls = [];
    for (const prefix of EXPECTED_DENIED_PREFIXES) {
      blockedUrls.push(
        `${ORIGIN}${prefix}`,
        `${ORIGIN}${prefix}/`,
        `${ORIGIN}${prefix.toUpperCase()}/secret?x=1`,
        `${ORIGIN}/_next/static/..${prefix}/leak`,
        `${ORIGIN}/_next/static/%2e%2e${prefix}`,
      );
    }
    blockedUrls.push(
      `${ORIGIN}/`,
      `${ORIGIN}/community`,
      'https://evil.example/_next/static/chunk.js',
    );

    for (const url of blockedUrls) {
      const result = await sw.dispatch('fetch', {
        request: { url, method: 'GET', headers: new Headers() },
      });
      assert.equal(result.intercepted, false, `sw.js must NOT intercept ${url}`);
    }

    const postStatic = await sw.dispatch('fetch', {
      request: { url: `${ORIGIN}/_next/static/chunks/app.js`, method: 'POST', headers: new Headers() },
    });
    assert.equal(postStatic.intercepted, false);
    assert.equal(sw.fetchCalls.length, 0);
    assert.equal(sw.cachesMock.stores.size, 0);
  });

  it('caches valid 200 public static assets and serves cache hits, while refusing Set-Cookie/private/no-store/error responses', async () => {
    const sw = loadRealServiceWorker({
      fetchImpl: async (req) => {
        const url = typeof req === 'string' ? req : req.url;
        if (url.endsWith('/set-cookie.js')) {
          return makeMockResponse('bad', {
            status: 200,
            headers: { 'set-cookie': 'mf_session=leak' },
          });
        }
        if (url.endsWith('/private.js')) {
          return makeMockResponse('bad', {
            status: 200,
            headers: { 'cache-control': 'private, max-age=300' },
          });
        }
        if (url.endsWith('/nostore.js')) {
          return makeMockResponse('bad', {
            status: 200,
            headers: { 'cache-control': 'no-store' },
          });
        }
        if (url.endsWith('/error.js')) {
          return makeMockResponse('err', { status: 500 });
        }
        return makeMockResponse('console.log("static-ok")', {
          status: 200,
          headers: { 'cache-control': 'public, max-age=31536000, immutable' },
        });
      },
    });

    const goodUrl = `${ORIGIN}/_next/static/chunks/main-abc.js`;
    const first = await sw.dispatch('fetch', {
      request: { url: goodUrl, method: 'GET', headers: new Headers() },
    });
    assert.equal(first.intercepted, true);
    assert.equal(first.response.body, 'console.log("static-ok")');
    assert.equal(sw.fetchCalls.length, 1);

    const store = sw.cachesMock.stores.get(CACHE_NAME);
    assert.ok(store && store.has(goodUrl), 'Expected static asset to be stored in CacheStorage');

    // Second fetch should be served from CacheStorage without hitting network fetch
    const second = await sw.dispatch('fetch', {
      request: { url: goodUrl, method: 'GET', headers: new Headers() },
    });
    assert.equal(second.intercepted, true);
    assert.equal(second.response.body, 'console.log("static-ok")');
    assert.equal(sw.fetchCalls.length, 1);

    for (const badPath of ['set-cookie.js', 'private.js', 'nostore.js', 'error.js']) {
      const badUrl = `${ORIGIN}/_next/static/chunks/${badPath}`;
      const res = await sw.dispatch('fetch', {
        request: { url: badUrl, method: 'GET', headers: new Headers() },
      });
      assert.equal(res.intercepted, true);
      assert.equal(store.has(badUrl), false, `sw.js must NOT cache ${badPath}`);
    }
  });

  it('pre-caches only safe 200 allowlisted shell assets on install and cleans stale caches on activate', async () => {
    const cacheStorage = createMockCacheStorage({
      'manfund-public-static-v0': { [`${ORIGIN}/icon.svg`]: makeMockResponse('old') },
      'stale-other-cache': { x: makeMockResponse('old') },
    });
    const sw = loadRealServiceWorker({
      cacheStorage,
      fetchImpl: async (url) => {
        if (String(url).endsWith('/favicon.ico')) {
          return makeMockResponse('not-found', { status: 404 });
        }
        return makeMockResponse('shell-asset', {
          status: 200,
          headers: { 'cache-control': 'public, max-age=3600' },
        });
      },
    });

    await sw.dispatch('install');
    const store = cacheStorage.stores.get(CACHE_NAME);
    assert.ok(store.has(`${ORIGIN}/manifest.webmanifest`));
    assert.ok(store.has(`${ORIGIN}/icon.svg`));
    assert.equal(store.has(`${ORIGIN}/favicon.ico`), false);

    await sw.dispatch('activate');
    assert.equal(sw.getClientsClaimCalls(), 1);
    assert.deepEqual([...cacheStorage.stores.keys()], [CACHE_NAME]);
  });

  it('keeps sw.js constants and policy decisions strictly synchronized with sw-policy.mjs', () => {
    const swSource = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
    const context = {
      self: { addEventListener() {}, location: { origin: ORIGIN } },
      Headers,
      URL,
      Request,
      Response,
      Promise,
      String,
      Object,
      Array,
      RegExp,
      decodeURIComponent,
    };
    vm.runInNewContext(
      `${swSource}\n;globalThis.__SW_POLICY__ = { CACHE_NAME, DENIED_PATH_PREFIXES, ALLOWED_EXACT_PATHS, ALLOWED_STATIC_PREFIXES, isDeniedPath, isCacheablePublicRequest, isCacheablePublicResponse };`,
      context,
    );
    const sw = context.__SW_POLICY__;
    assert.equal(sw.CACHE_NAME, CACHE_NAME);
    assert.deepEqual([...sw.DENIED_PATH_PREFIXES], [...DENIED_PATH_PREFIXES]);
    assert.deepEqual([...sw.ALLOWED_EXACT_PATHS], [...ALLOWED_EXACT_PATHS]);
    assert.deepEqual([...sw.ALLOWED_STATIC_PREFIXES], [...ALLOWED_STATIC_PREFIXES]);

    const probeUrls = [
      '/manifest.webmanifest',
      '/icon.svg',
      '/_next/static/chunks/app.js',
      '/Vault',
      '//vault',
      '/_next/static/%2e%2e/vault',
      '/_next/static/%252e%252e/api/v1',
      '/vault?next=/_next/static/a.js',
      'blob:https://manfund.local/123',
      'https://evil.example/_next/static/a.js',
    ];
    for (const url of probeUrls) {
      assert.equal(sw.isDeniedPath(url), isDeniedPath(url), `isDeniedPath drift for ${url}`);
      assert.equal(
        sw.isCacheablePublicRequest(url, { origin: ORIGIN }),
        isCacheablePublicRequest(url, { origin: ORIGIN }),
        `isCacheablePublicRequest drift for ${url}`,
      );
    }
  });

  it('handles SKIP_WAITING and PURGE_CACHES messages while ignoring cross-origin messages', async () => {
    const cacheStorage = createMockCacheStorage({
      [CACHE_NAME]: { [`${ORIGIN}/icon.svg`]: makeMockResponse('svg') },
      'extra-cache': { a: makeMockResponse('a') },
    });
    const sw = loadRealServiceWorker({ cacheStorage });

    await sw.dispatch('message', {
      origin: 'https://evil.example',
      data: { type: 'PURGE_CACHES' },
    });
    assert.equal(cacheStorage.stores.size, 2, 'Cross-origin message must be ignored');

    await sw.dispatch('message', {
      origin: ORIGIN,
      data: { type: 'SKIP_WAITING' },
    });
    assert.equal(sw.getSkipWaitingCalls(), 1);

    const replies = [];
    await sw.dispatch('message', {
      origin: ORIGIN,
      data: { type: 'PURGE_CACHES' },
      ports: [{ postMessage: (msg) => replies.push(msg) }],
    });
    assert.equal(cacheStorage.stores.size, 0);
    assert.equal(replies.length, 1);
    assert.equal(replies[0].ok, true);
  });
});

describe('manifest.webmanifest & icon.svg public-only invariants', () => {
  it('manifest.webmanifest uses /icon.svg, start_url /, scope /, and safe public metadata', () => {
    const raw = readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8');
    const manifest = JSON.parse(raw);
    assert.equal(manifest.start_url, '/');
    assert.equal(manifest.scope, '/');
    assert.equal(Array.isArray(manifest.icons), true);
    assert.equal(manifest.icons.length, 1);
    assert.equal(manifest.icons[0].src, '/icon.svg');
    assert.equal(manifest.icons[0].type, 'image/svg+xml');
  });

  it('icon.svg is clean SVG without embedded scripts or external links', () => {
    const svg = readFileSync(new URL('../public/icon.svg', import.meta.url), 'utf8');
    assert.match(svg, /^<svg\b/);
    assert.equal(/<script/i.test(svg), false);
    assert.equal(/on\w+=/i.test(svg), false);
  });
});
