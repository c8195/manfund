import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import test from 'node:test';
import { syncSafeLinkCursor } from '../platform/safelink-worker.mjs';
import {
  buildOembedPayload,
  decodeDiscoveryCursor,
  decodeDiscoveryKeysetCursor,
  DiscoveryValidationError,
  encodeDiscoveryCursor,
  encodeDiscoveryKeysetCursor,
  M6_DISCOVERY_ROUTES,
  parseOembedTargetUrl,
  scoreFeedItems,
  validateCollectionInput,
  validateFeedConfigInput,
  validateStarterPackInput,
} from './discovery.mjs';
import { createDiscoveryHttpHandler } from './discovery-http.mjs';
import { postgresDiscovery } from './postgres-discovery.mjs';

const ACTOR_ID = '00000000-0000-4000-8000-0000000000a1';
const OTHER_ID = '00000000-0000-4000-8000-0000000000b2';
const PACK_ID = '00000000-0000-4000-8000-0000000000c3';
const COL_ID = '00000000-0000-4000-8000-0000000000d4';
const FEED_ID = '00000000-0000-4000-8000-0000000000e5';
const POST_ID = '00000000-0000-4000-8000-0000000000f6';
const ARTICLE_ID = '00000000-0000-4000-8000-000000000017';

function makeMockPool(handler, { failActor = false } = {}) {
  const queries = [];
  return {
    queries,
    async connect() {
      return {
        async query(sql, params = []) {
          queries.push({ sql, params });
          if (
            sql === 'BEGIN' ||
            sql === 'COMMIT' ||
            sql === 'ROLLBACK' ||
            sql.startsWith('SET LOCAL') ||
            sql.startsWith('SAVEPOINT') ||
            sql.startsWith('RELEASE SAVEPOINT') ||
            sql.startsWith('ROLLBACK TO SAVEPOINT')
          ) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes('require_active_actor')) {
            if (failActor) throw new Error('UNAUTHORIZED');
            return { rows: [{ account_id: ACTOR_ID }], rowCount: 1 };
          }
          if (sql.includes('set_config')) {
            return { rows: [{ set_config: '' }], rowCount: 1 };
          }
          return handler(sql, params, queries);
        },
        release() {},
      };
    },
  };
}

test('M6_DISCOVERY_ROUTES matches openapi/discovery.json paths 1-to-1', () => {
  const oa = JSON.parse(readFileSync(new URL('../../openapi/discovery.json', import.meta.url), 'utf8'));
  const oaRoutes = new Set(Object.keys(oa.paths || {}).map(p => p.replace(/^\/api\/v1\/discovery\//, '')));
  assert.equal(M6_DISCOVERY_ROUTES.size, 29);
  for (const r of M6_DISCOVERY_ROUTES) {
    assert.equal(oaRoutes.has(r), true, `Missing ${r} in openapi/discovery.json`);
  }
  for (const r of oaRoutes) {
    assert.equal(M6_DISCOVERY_ROUTES.has(r), true, `Extra ${r} in openapi/discovery.json`);
  }
});

test('validateStarterPackInput, validateCollectionInput, and validateFeedConfigInput enforce ADR-009 and bounds', () => {
  const sp = validateStarterPackInput({
    title: '  Indie \u202ECrew  ',
    memberHandles: ['@Alice', 'bob'],
    feedIds: [FEED_ID],
  });
  assert.equal(sp.title, 'Indie Crew');
  assert.deepEqual(sp.memberHandles, ['alice', 'bob']);
  assert.deepEqual(sp.feedIds, [FEED_ID]);

  assert.throws(
    () => validateStarterPackInput({
      title: 'Too Many Feeds',
      feedIds: [
        '00000000-0000-4000-8000-000000000001',
        '00000000-0000-4000-8000-000000000002',
        '00000000-0000-4000-8000-000000000003',
        '00000000-0000-4000-8000-000000000004',
        '00000000-0000-4000-8000-000000000005',
        '00000000-0000-4000-8000-000000000006',
      ],
    }),
    err => err instanceof DiscoveryValidationError && err.code === 'TOO_MANY_FEEDS',
  );

  const col = validateCollectionInput({
    title: 'Camera Refs',
    visibility: 'unlisted',
    items: [{ type: 'article', slug: 'lens-guide', note: 'Must read' }],
  });
  assert.equal(col.visibility, 'unlisted');
  assert.equal(col.items[0].slug, 'lens-guide');

  assert.throws(
    () => validateFeedConfigInput({ name: 'Semantic Feed', semanticSearchEnabled: true }),
    err => err instanceof DiscoveryValidationError && err.status === 400 && err.code === 'ADR_009_FTS_ONLY',
  );

  const fc = validateFeedConfigInput({
    name: 'Indie FTS',
    chronologicalOnly: false,
    targetingBucket: 'feed_active_user',
    ftsWeight: 3.5,
    followWeight: 2,
    includeTags: ['#Film'],
  });
  assert.equal(fc.semanticSearchEnabled, false);
  assert.equal(fc.ftsWeight, 3.5);
  assert.deepEqual(fc.includeTags, ['film']);
});

test('scoreFeedItems deterministically ranks FTS, follow, tag, recency, and diversity penalty', () => {
  const nowMs = Date.parse('2026-12-28T12:00:00.000Z');
  const items = [
    { id: '1', authorId: 'a1', tags: ['camera'], createdAt: '2026-12-28T11:00:00.000Z', ftsRank: 0.9 },
    { id: '2', authorId: 'a1', tags: ['camera'], createdAt: '2026-12-28T10:30:00.000Z', ftsRank: 0.85 },
    { id: '3', authorId: 'a2', tags: ['sound'], createdAt: '2026-12-28T11:30:00.000Z', ftsRank: 0.7 },
  ];

  const ranked = scoreFeedItems(
    items,
    { chronologicalOnly: false, ftsWeight: 2.0, followWeight: 1.5, tagWeight: 1.0, recencyWeight: 1.0, diversityWeight: 2.0 },
    { nowMs, followedAuthorIds: new Set(['a2']), preferredTags: new Set(['camera']) },
  );
  // a2 gets followWeight 1.5 and no diversity penalty, while a1's second post ('2') gets diversity penalty
  assert.equal(ranked[0].id, '3');
  assert.equal(ranked[1].id, '1');
  assert.equal(ranked[2].id, '2');

  const chrono = scoreFeedItems(items, { chronologicalOnly: true }, { nowMs });
  assert.deepEqual(chrono.map(x => x.id), ['3', '1', '2']);
});

test('starter-packs/upsert validates feedIds visibility, resolves members via public_search_profiles, and bulk-follow maps BLOCKED_USER', async () => {
  const upsertPackPool = makeMockPool(async (sql) => {
    assert.doesNotMatch(sql, /FROM mf_identity\.account/i);
    if (sql.includes('public_search_profiles WHERE lower(handle)')) {
      return { rows: [{ account_id: OTHER_ID, handle: 'bob' }], rowCount: 1 };
    }
    if (sql.includes('public_search_profiles WHERE account_id = ANY')) {
      return { rows: [{ account_id: OTHER_ID }], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO mf_community.starter_pack')) {
      return {
        rows: [{
          id: PACK_ID,
          creator_id: ACTOR_ID,
          slug: 'valid-pack',
          title: 'Valid Pack',
          description: '',
          member_account_ids: [OTHER_ID],
          feed_ids: [],
          bulk_follow_count: 0,
          created_at: '2026-12-28T00:00:00.000Z',
          updated_at: '2026-12-28T00:00:00.000Z',
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM mf_profile.public_search_profiles')) {
      return { rows: [{ account_id: ACTOR_ID, handle: 'alice', stage_name: 'Alice' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  const [upStatus, upData] = await postgresDiscovery(upsertPackPool, {
    route: 'starter-packs/upsert',
    method: 'POST',
    token: 'valid_token_123456',
    body: { title: 'Valid Pack', slug: 'valid-pack', memberHandles: ['@bob'] },
  });
  assert.equal(upStatus, 201);
  assert.deepEqual(upData.starterPack.memberAccountIds, [OTHER_ID]);

  const privateFeedPool = makeMockPool(async (sql) => {
    if (sql.includes('FROM mf_community.feed_config')) {
      return {
        rows: [{ id: FEED_ID, account_id: OTHER_ID, is_public: false, archived: false }],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  });

  const [status, data] = await postgresDiscovery(privateFeedPool, {
    route: 'starter-packs/upsert',
    method: 'POST',
    token: 'valid_token_123456',
    body: { title: 'My Pack', feedIds: [FEED_ID] },
  });
  assert.equal(status, 403);
  assert.equal(data.error, 'FORBIDDEN');

  const blockedFollowPool = makeMockPool(async (sql) => {
    if (sql.includes('bulk_follow_starter_pack')) {
      const err = new Error('BLOCKED_USER');
      err.code = '42501';
      throw err;
    }
    return { rows: [], rowCount: 0 };
  });
  const [bStatus, bData] = await postgresDiscovery(blockedFollowPool, {
    route: 'starter-packs/bulk-follow',
    method: 'POST',
    token: 'valid_token_123456',
    body: { packId: PACK_ID },
  });
  assert.equal(bStatus, 403);
  assert.equal(bData.error, 'BLOCKED_USER');

  const okFollowPool = makeMockPool(async (sql) => {
    if (sql.includes('bulk_follow_starter_pack')) {
      return {
        rows: [{
          res: {
            packId: PACK_ID,
            followedAccountIds: [OTHER_ID],
            newlyFollowedCount: 1,
            skippedBlockedOrSelfIds: [ACTOR_ID],
          },
        }],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  });
  const [okStatus, okData] = await postgresDiscovery(okFollowPool, {
    route: 'starter-packs/bulk-follow',
    method: 'POST',
    token: 'valid_token_123456',
    body: { packId: PACK_ID },
  });
  assert.equal(okStatus, 200);
  assert.equal(okData.newlyFollowedCount, 1);
  assert.equal(okData.skippedCount, 1);
});

test('search enforces date validation, HMAC cursor scope/filter binding, and safe has:media SQL without mf_uploads.media_object', async () => {
  const pool = makeMockPool(async (sql) => {
    assert.doesNotMatch(sql, /mf_uploads\.media_object/i);
    if (sql.includes('FROM mf_community.feed_post fp')) {
      assert.match(sql, /get_attachment_scan_status/);
      assert.match(sql, /is_author_blocked_for_viewer/);
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  });

  const [badDateStatus, badDateBody] = await postgresDiscovery(pool, {
    route: 'search',
    method: 'GET',
    params: new URLSearchParams({ q: 'since:2026-02-30' }),
  });
  assert.equal(badDateStatus, 400);
  assert.equal(badDateBody.error, 'INVALID_SEARCH_DATE');

  const anonCursor = encodeDiscoveryCursor({
    rank: 20,
    id: POST_ID,
    scopeKey: 'anon',
    filterKey: JSON.stringify({ q: 'has:media', type: 'posts' }),
  });

  // Tampered or scope-changed cursor rejected with 400 INVALID_CURSOR
  const [scopeMismatchStatus, scopeMismatchBody] = await postgresDiscovery(pool, {
    route: 'search',
    method: 'GET',
    token: 'valid_token_123456',
    params: new URLSearchParams({ q: 'has:media', type: 'posts', cursor: anonCursor }),
  });
  assert.equal(scopeMismatchStatus, 400);
  assert.equal(scopeMismatchBody.error, 'INVALID_CURSOR');

  const [okStatus] = await postgresDiscovery(pool, {
    route: 'search',
    method: 'GET',
    params: new URLSearchParams({ q: 'has:media tag:cinema lang:te since:2026-01-01', type: 'posts' }),
  });
  assert.equal(okStatus, 200);
});

test('safelink/rules and og-card/labels enforce governance capability + fresh MFA (403 otherwise)', async () => {
  const nonGovPool = makeMockPool(async (sql) => {
    if (sql.includes('is_governance_operator')) return { rows: [{ ok: false }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });

  const [gStatus, gData] = await postgresDiscovery(nonGovPool, {
    route: 'safelink/rules',
    method: 'GET',
    token: 'valid_token_123456',
  });
  assert.equal(gStatus, 403);
  assert.equal(gData.error, 'PRIVILEGED_CAPABILITY_REQUIRED');

  const [lStatus, lData] = await postgresDiscovery(nonGovPool, {
    route: 'og-card/labels',
    method: 'POST',
    token: 'valid_token_123456',
    body: { op: 'issue', accountId: OTHER_ID, labelVal: 'sensitive' },
  });
  assert.equal(lStatus, 403);
  assert.equal(lData.error, 'PRIVILEGED_CAPABILITY_REQUIRED');

  const staleMfaPool = makeMockPool(async (sql) => {
    if (sql.includes('is_governance_operator')) return { rows: [{ ok: true }], rowCount: 1 };
    if (sql.includes('mfa_assertion')) return { rows: [{ ok: false }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });

  const [mfaStatus, mfaData] = await postgresDiscovery(staleMfaPool, {
    route: 'safelink/rules',
    method: 'POST',
    token: 'valid_token_123456',
    body: { url: 'evil.example.invalid', pattern: 'domain', action: 'block' },
  });
  assert.equal(mfaStatus, 403);
  assert.equal(mfaData.error, 'MFA_STEP_UP_REQUIRED');

  // SafeLink SSRF check & short-link creation block 127.0.0.1 and 169.254.169.254
  const [ssrfStatus, ssrfData] = await postgresDiscovery(nonGovPool, {
    route: 'links/create',
    method: 'POST',
    token: 'valid_token_123456',
    body: { targetUrl: 'http://169.254.169.254/latest/meta-data/' },
  });
  assert.equal(ssrfStatus, 400);
  assert.equal(ssrfData.error, 'SAFELINK_URL_BLOCKED');
});

test('oembed ignores viewer cookies, emits iframe only for /post/<uuid>, and escaped blockquote for articles/packs/collections', async () => {
  assert.throws(
    () => parseOembedTargetUrl('https://evil.invalid/post/' + POST_ID, 'http://127.0.0.1:3000'),
    err => err instanceof DiscoveryValidationError && err.status === 400,
  );

  const postEmbed = buildOembedPayload({
    target: { kind: 'post', id: POST_ID },
    item: { id: POST_ID, title: 'Set Day 1', authorHandle: 'alice', authorStageName: 'Alice' },
    origin: 'http://127.0.0.1:3000',
  });
  assert.match(postEmbed.html, /^<iframe src="http:\/\/127\.0\.0\.1:3000\/embed\/post\//);

  const artEmbed = buildOembedPayload({
    target: { kind: 'article', slug: 'lighting-101' },
    item: { id: ARTICLE_ID, slug: 'lighting-101', title: 'Lighting <101>', summary: 'Key & Fill', authorHandle: 'alice' },
    origin: 'http://127.0.0.1:3000',
  });
  assert.match(artEmbed.html, /^<blockquote class="manfund-embed">/);
  assert.doesNotMatch(artEmbed.html, /<iframe/);
  assert.match(artEmbed.html, /Lighting &lt;101&gt;/);

  const pool = makeMockPool(async (sql) => {
    if (sql.includes('FROM mf_community.feed_post')) {
      assert.match(sql, /visibility = 'PUBLIC'/);
      return {
        rows: [{ id: POST_ID, author_id: ACTOR_ID, title: 'Public Set Note', body: 'Hello' }],
        rowCount: 1,
      };
    }
    if (sql.includes('public_search_profiles')) {
      return { rows: [{ account_id: ACTOR_ID, handle: 'alice', stage_name: 'Alice' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }, { failActor: true });

  // Even with a bad/present bearer token, oembed ignores session auth and only queries PUBLIC
  const [status, data] = await postgresDiscovery(pool, {
    route: 'oembed',
    method: 'GET',
    token: 'should_be_ignored_token',
    params: new URLSearchParams({ url: `http://127.0.0.1:3000/post/${POST_ID}` }),
  });
  assert.equal(status, 200);
  assert.equal(data.type, 'rich');
  assert.match(data.html, /<iframe src="http:\/\/127\.0\.0\.1:3000\/embed\/post\//);

  const [fmtStatus, fmtData] = await postgresDiscovery(pool, {
    route: 'oembed',
    method: 'GET',
    params: new URLSearchParams({ url: `http://127.0.0.1:3000/post/${POST_ID}`, format: 'xml' }),
  });
  assert.equal(fmtStatus, 501);
  assert.equal(fmtData.error, 'OEMBED_FORMAT_NOT_SUPPORTED');
});

test('discovery-http serves raw PNG bytes for og-card, SVG for starter-packs/qr, and .well-known payloads', async () => {
  const pool = makeMockPool(async (sql) => {
    if (sql.includes('FROM mf_community.starter_pack WHERE slug') || (sql.includes('FROM mf_community.starter_pack') && sql.includes('sp.slug = $1'))) {
      return {
        rows: [{
          id: PACK_ID,
          creator_id: ACTOR_ID,
          slug: 'indie-directors',
          title: 'Indie Directors',
          description: 'Curated filmmakers',
          member_account_ids: [OTHER_ID],
          feed_ids: [],
          bulk_follow_count: 2,
          created_at: '2026-12-28T00:00:00.000Z',
          updated_at: '2026-12-28T00:00:00.000Z',
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('public_search_profiles')) {
      return {
        rows: [
          { account_id: ACTOR_ID, handle: 'alice', stage_name: 'Alice' },
          { account_id: OTHER_ID, handle: 'bob', stage_name: 'Bob' },
        ],
        rowCount: 2,
      };
    }
    if (sql.includes('is_avatar_hidden_for_og')) {
      const targetId = sql.includes('is_avatar_hidden_for_og');
      assert.ok(targetId);
      return { rows: [{ hidden: true }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const handler = createDiscoveryHttpHandler({ authPool: pool });
  const server = http.createServer((req, res) => { void handler(req, res); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}/api/v1/discovery`;

    const ogRes = await fetch(`${base}/og-card?kind=starter_pack&slug=indie-directors`);
    assert.equal(ogRes.status, 200);
    assert.equal(ogRes.headers.get('content-type'), 'image/png');
    assert.equal(ogRes.headers.get('cache-control'), 'public, max-age=300, stale-while-revalidate=600');
    assert.match(ogRes.headers.get('etag') || '', /^W\/"[0-9a-f]{24}"$/);
    assert.equal(ogRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(ogRes.headers.get('x-mf-hidden-avatars'), '2');
    const pngBuf = Buffer.from(await ogRes.arrayBuffer());
    assert.deepEqual(pngBuf.subarray(0, 8), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    // Conditional If-None-Match on og-card returns 304 Not Modified
    const og304 = await fetch(`${base}/og-card?kind=starter_pack&slug=indie-directors`, {
      headers: { 'if-none-match': ogRes.headers.get('etag') },
    });
    assert.equal(og304.status, 304);

    const qrRes = await fetch(`${base}/starter-packs/qr?slug=indie-directors`);
    assert.equal(qrRes.status, 200);
    assert.equal(qrRes.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
    const qrSvg = await qrRes.text();
    assert.match(qrSvg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);

    const aasaRes = await fetch(`${base}/.well-known/apple-app-site-association`);
    assert.equal(aasaRes.status, 200);
    const aasa = await aasaRes.json();
    assert.ok(Array.isArray(aasa.applinks.details));

    const didRes = await fetch(`${base}/.well-known/atproto-did`);
    assert.equal(didRes.status, 200);
    assert.equal(didRes.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(await didRes.text(), 'did:web:manfund.synthetic.invalid');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('syncSafeLinkCursor verifies mf_processor role and advances cursor idempotently', async () => {
  const unsafePool = {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes("session_user = 'mf_processor'")) return { rows: [{ ok: false }] };
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  await assert.rejects(() => syncSafeLinkCursor(unsafePool), /UNSAFE_WORKER_POOL/);

  const okPool = {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes("session_user = 'mf_processor'")) return { rows: [{ ok: true }] };
          if (sql.includes('sync_safelink_cursor')) {
            return { rows: [{ res: { cursor: '5', previousCursor: '2' } }] };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const res = await syncSafeLinkCursor(okPool);
  assert.deepEqual(res, { cursor: '5', previousCursor: '2' });
});

test('discovery keyset cursors round-trip, reject tampering/mismatch, preserve stable snapshotAt, and omit OFFSET', async () => {
  // Backwards-compatible v1 cursor round-trip
  const v1 = encodeDiscoveryCursor({ rank: 1.5, id: POST_ID, scopeKey: 'anon', filterKey: 'f1' });
  const v1Decoded = decodeDiscoveryCursor({ cursor: v1, expectedScopeKey: 'anon', expectedFilterKey: 'f1' });
  assert.equal(v1Decoded.id, POST_ID);

  // v2 keyset cursor round-trip & tamper/scope/filter rejection
  const payload = {
    score: 2.25,
    ts: 1735387200000,
    tsIso: '2026-12-28T12:00:00.000Z',
    id: POST_ID,
    snapshotAt: 1735387500000,
  };
  const v2 = encodeDiscoveryKeysetCursor({ payload, scopeKey: ACTOR_ID, filterKey: 'feed-a' });
  assert.deepEqual(
    decodeDiscoveryKeysetCursor({ cursor: v2, expectedScopeKey: ACTOR_ID, expectedFilterKey: 'feed-a' }),
    payload,
  );
  assert.throws(
    () => decodeDiscoveryKeysetCursor({ cursor: `${v2}x`, expectedScopeKey: ACTOR_ID, expectedFilterKey: 'feed-a' }),
    err => err instanceof DiscoveryValidationError && err.code === 'INVALID_CURSOR',
  );
  assert.throws(
    () => decodeDiscoveryKeysetCursor({ cursor: v2, expectedScopeKey: OTHER_ID, expectedFilterKey: 'feed-a' }),
    err => err instanceof DiscoveryValidationError && err.code === 'INVALID_CURSOR',
  );
  assert.throws(
    () => decodeDiscoveryKeysetCursor({ cursor: v2, expectedScopeKey: ACTOR_ID, expectedFilterKey: 'feed-b' }),
    err => err instanceof DiscoveryValidationError && err.code === 'INVALID_CURSOR',
  );

  // feeds/run keeps snapshotAt stable across pages and uses zero OFFSET
  const snapshotArgs = [];
  const feedPool = makeMockPool(async (sql, params) => {
    assert.doesNotMatch(sql, /\bOFFSET\b/i);
    if (sql.includes('FROM mf_community.feed_post fp')) {
      snapshotArgs.push(params[2]);
      return {
        rows: [
          {
            id: '00000000-0000-4000-8000-000000000011',
            author_id: ACTOR_ID,
            post_kind: 'TEXT',
            title: 'Post 1',
            body: 'Body 1',
            visibility: 'PUBLIC',
            content_warning: '',
            language: 'en',
            tags: [],
            hashtags: [],
            created_at: '2026-12-28T11:00:00.000Z',
            fts_rank: 0.9,
          },
          {
            id: '00000000-0000-4000-8000-000000000010',
            author_id: OTHER_ID,
            post_kind: 'TEXT',
            title: 'Post 2',
            body: 'Body 2',
            visibility: 'PUBLIC',
            content_warning: '',
            language: 'en',
            tags: [],
            hashtags: [],
            created_at: '2026-12-28T10:00:00.000Z',
            fts_rank: 0.5,
          },
        ],
        rowCount: 2,
      };
    }
    return { rows: [], rowCount: 0 };
  });

  const [p1Status, p1Body] = await postgresDiscovery(feedPool, {
    route: 'feeds/run',
    method: 'GET',
    params: new URLSearchParams({ limit: '1' }),
  });
  assert.equal(p1Status, 200);
  assert.equal(p1Body.items.length, 1);
  assert.ok(p1Body.nextCursor);
  const decodedPage1Cursor = decodeDiscoveryKeysetCursor({
    cursor: p1Body.nextCursor,
    expectedScopeKey: 'anon',
    expectedFilterKey: JSON.stringify({ configId: null, slug: null, q: '', bucket: 'all' }),
  });

  const [p2Status] = await postgresDiscovery(feedPool, {
    route: 'feeds/run',
    method: 'GET',
    params: new URLSearchParams({ limit: '1', cursor: p1Body.nextCursor }),
  });
  assert.equal(p2Status, 200);
  assert.equal(snapshotArgs.length, 2);
  assert.equal(snapshotArgs[0], new Date(decodedPage1Cursor.snapshotAt).toISOString());
  assert.equal(snapshotArgs[1], new Date(decodedPage1Cursor.snapshotAt).toISOString());

  // search uses keyset cursors and zero OFFSET across all buckets
  const searchPool = makeMockPool(async (sql) => {
    assert.doesNotMatch(sql, /\bOFFSET\b/i);
    if (sql.includes('FROM mf_community.feed_post fp')) {
      return {
        rows: [
          {
            id: '00000000-0000-4000-8000-000000000021',
            author_id: ACTOR_ID,
            post_kind: 'TEXT',
            title: 'Match A',
            body: 'Camera rig',
            visibility: 'PUBLIC',
            content_warning: '',
            language: 'en',
            tags: [],
            hashtags: [],
            created_at: '2026-12-28T11:00:00.000Z',
            rank: 0.8,
          },
          {
            id: '00000000-0000-4000-8000-000000000020',
            author_id: ACTOR_ID,
            post_kind: 'TEXT',
            title: 'Match B',
            body: 'Camera rig',
            visibility: 'PUBLIC',
            content_warning: '',
            language: 'en',
            tags: [],
            hashtags: [],
            created_at: '2026-12-28T10:00:00.000Z',
            rank: 0.4,
          },
        ],
        rowCount: 2,
      };
    }
    return { rows: [], rowCount: 0 };
  });

  const [s1Status, s1Body] = await postgresDiscovery(searchPool, {
    route: 'search',
    method: 'GET',
    params: new URLSearchParams({ q: 'camera', type: 'posts', limit: '1' }),
  });
  assert.equal(s1Status, 200);
  assert.equal(s1Body.posts.length, 1);
  assert.ok(s1Body.nextCursor);
  const [s2Status] = await postgresDiscovery(searchPool, {
    route: 'search',
    method: 'GET',
    params: new URLSearchParams({ q: 'camera', type: 'posts', limit: '1', cursor: s1Body.nextCursor }),
  });
  assert.equal(s2Status, 200);
});
