import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {
  ArticleValidationError,
  buildArticlesAtomFeed,
  buildArticlesRssFeed,
  M5_ARTICLE_ROUTES,
  resolvePublicWebOrigin,
  validateArticleInput,
  validateContextNoteInput,
  validateSeriesInput,
} from './articles.mjs';
import { createArticlesHttpHandler } from './articles-http.mjs';
import { postgresArticles } from './postgres-articles.mjs';

const ACTOR_ID = '00000000-0000-4000-8000-0000000000a1';
const OTHER_ID = '00000000-0000-4000-8000-0000000000b2';
const ARTICLE_ID = '00000000-0000-4000-8000-0000000000c3';
const SERIES_ID = '00000000-0000-4000-8000-0000000000d4';
const ORG_ID = '00000000-0000-4000-8000-0000000000e5';
const SPACE_ID = '00000000-0000-4000-8000-0000000000f6';
const NOTE_ID = '00000000-0000-4000-8000-000000000017';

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
            if (failActor) {
              throw new Error('UNAUTHORIZED');
            }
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

function makeSampleArticleRow(overrides = {}) {
  return {
    id: ARTICLE_ID,
    author_id: ACTOR_ID,
    series_id: null,
    organization_id: null,
    subcommunity_id: null,
    slug: 'cinematography-notes',
    title: 'Cinematography Notes',
    summary: 'Lighting ratios and lens choices.',
    body_markdown: '## Setup\n\nUse soft key light.',
    body_html: '<h2 id="setup">Setup</h2>\n<p>Use soft key light.</p>',
    toc_json: [{ depth: 2, id: 'setup', text: 'Setup' }],
    reading_time_minutes: 1,
    word_count: 6,
    series_position: null,
    tags: ['lighting', 'film'],
    canonical_url: null,
    cover_image_url: null,
    ai_disclosure_level: 'NONE',
    status: 'PUBLISHED',
    revision: 1,
    published_at: '2026-12-28T00:00:00.000Z',
    created_at: '2026-12-28T00:00:00.000Z',
    updated_at: '2026-12-28T00:00:00.000Z',
    edited_at: null,
    ...overrides,
  };
}

test('M5_ARTICLE_ROUTES contains all 18 publishing routes', () => {
  assert.equal(M5_ARTICLE_ROUTES.size, 18);
  for (const r of [
    'openapi.json',
    'list',
    'detail',
    'create',
    'update',
    'delete',
    'preview',
    'series',
    'series/upsert',
    'coauthors/invite',
    'coauthors/respond',
    'coauthors/remove',
    'context-notes',
    'context-notes/create',
    'context-notes/moderate',
    'orgs',
    'feed.rss',
    'feed.atom',
  ]) {
    assert.equal(M5_ARTICLE_ROUTES.has(r), true, `Missing route ${r}`);
  }
});

test('validateArticleInput strips BIDI, validates tags (<=4), URLs, AI disclosure, and renders AST', () => {
  const valid = validateArticleInput({
    title: '  \u202EProduction Sound Workflow  ',
    summary: 'Boom \u2066mic\u2069 notes',
    bodyMarkdown: '# Intro\n\nRecord **clean** room tone.\n\n<script>alert(1)</script>',
    tags: ['#Sound', 'Production', 'sound', 'Indie_Film', 'Audio-2026'],
    canonicalUrl: 'https://studio.example/articles/sound',
    coverImageUrl: 'https://cdn.studio.example/cover.png',
    aiDisclosureLevel: 'ASSISTED_EDITING',
    status: 'PUBLISHED',
    seriesPosition: 2,
  });

  assert.equal(valid.title, 'Production Sound Workflow');
  assert.equal(valid.summary, 'Boom mic notes');
  assert.equal(valid.bidiStripped, false); // bodyMarkdown had no BIDI
  assert.deepEqual(valid.tags, ['sound', 'production', 'indie_film', 'audio-2026']);
  assert.equal(valid.aiDisclosureLevel, 'ASSISTED_EDITING');
  assert.equal(valid.status, 'PUBLISHED');
  assert.equal(valid.seriesPosition, 2);
  assert.match(valid.slug, /^production-sound-workflow-[a-z0-9]+$/);
  assert.match(valid.bodyHtml, /<h1 id="intro">Intro<\/h1>/);
  assert.doesNotMatch(valid.bodyHtml, /<script>/);
  assert.equal(valid.toc.length, 1);
  assert.equal(valid.readingTimeMinutes, 1);

  assert.throws(
    () => validateArticleInput({
      title: 'Valid Title',
      bodyMarkdown: 'Hello world',
      tags: ['a', 'b', 'c', 'd', 'e'],
    }),
    (err) => err instanceof ArticleValidationError && err.status === 400 && err.code === 'TOO_MANY_TAGS',
  );

  assert.throws(
    () => validateArticleInput({
      title: 'Valid Title',
      bodyMarkdown: 'Hello world',
      canonicalUrl: 'javascript:alert(1)',
    }),
    (err) => err instanceof ArticleValidationError && err.code === 'INVALID_CANONICAL_URL',
  );

  assert.throws(
    () => validateArticleInput({
      title: 'Valid Title',
      bodyMarkdown: 'Hello world',
      coverImageUrl: 'http://cdn.studio.example/cover.png',
    }),
    (err) => err instanceof ArticleValidationError && err.code === 'INVALID_COVER_IMAGE_URL',
  );

  assert.throws(
    () => validateArticleInput({
      title: 'Valid Title',
      summary: 's'.repeat(301),
      bodyMarkdown: 'Hello world',
    }),
    (err) => err instanceof ArticleValidationError && err.status === 400 && err.code === 'INVALID_ARTICLE_SUMMARY',
  );

  const bodyBidi = validateArticleInput({
    title: 'BIDI Body Check',
    bodyMarkdown: 'Hello \u202Eworld\u202C!',
  });
  assert.equal(bodyBidi.bidiStripped, true);
  assert.equal(bodyBidi.bodyMarkdown, 'Hello world!');
});

test('validateSeriesInput and validateContextNoteInput enforce bounds and BIDI stripping', () => {
  const s = validateSeriesInput({
    title: 'Camera \u202EPackage Guide',
    description: 'Lenses and bodies',
    orderedArticleIds: [ARTICLE_ID],
  });
  assert.equal(s.title, 'Camera Package Guide');
  assert.equal(s.slug, 'camera-package-guide');
  assert.deepEqual(s.orderedArticleIds, [ARTICLE_ID]);

  const n = validateContextNoteInput({
    noteText: '  Updated\u202E firmware specs in v2.1 release notes. ',
    noteKind: 'CORRECTION',
  });
  assert.equal(n.noteText, 'Updated firmware specs in v2.1 release notes.');
  assert.equal(n.noteKind, 'CORRECTION');

  assert.throws(
    () => validateContextNoteInput({ noteText: 'Too short' }),
    (err) => err instanceof ArticleValidationError && err.code === 'INVALID_NOTE_TEXT',
  );
});

test('resolvePublicWebOrigin validates PUBLIC_WEB_ORIGIN and ignores untrusted origins', () => {
  assert.equal(resolvePublicWebOrigin(undefined), 'http://127.0.0.1:3000');
  assert.equal(resolvePublicWebOrigin('http://localhost:3100/'), 'http://localhost:3100');
  assert.equal(resolvePublicWebOrigin('https://manfund.example/subpath'), 'https://manfund.example');
  assert.equal(resolvePublicWebOrigin('http://evil.example'), 'http://127.0.0.1:3000');
  assert.equal(resolvePublicWebOrigin('https://user:pass@manfund.example'), 'http://127.0.0.1:3000');
});

test('postgresArticles rejects non-member coauthor with 403 COAUTHOR_NOT_MEMBER', async () => {
  const pool = makeMockPool(async (sql) => {
    if (sql.includes('FROM mf_community.article WHERE id')) {
      return {
        rows: [makeSampleArticleRow({ organization_id: ORG_ID, subcommunity_id: SPACE_ID })],
        rowCount: 1,
      };
    }
    if (sql.includes('public_search_profiles WHERE lower(handle)')) {
      return { rows: [{ account_id: OTHER_ID, handle: 'outsider' }], rowCount: 1 };
    }
    if (sql.includes('is_article_org_space_member')) {
      return { rows: [{ ok: false }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const [status, data] = await postgresArticles(pool, {
    route: 'coauthors/invite',
    method: 'POST',
    token: 'valid_token_123456',
    body: { articleId: ARTICLE_ID, coauthorHandle: 'outsider' },
  });

  assert.equal(status, 403);
  assert.equal(data.error, 'COAUTHOR_NOT_MEMBER');
});

test('postgresArticles rejects stale expectedRevision with 409 ARTICLE_REVISION_CONFLICT', async () => {
  const pool = makeMockPool(async (sql) => {
    if (sql.includes('FROM mf_community.article WHERE id')) {
      return { rows: [makeSampleArticleRow({ revision: 3 })], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const [status, data] = await postgresArticles(pool, {
    route: 'update',
    method: 'POST',
    token: 'valid_token_123456',
    body: { articleId: ARTICLE_ID, expectedRevision: 2, title: 'Updated Title' },
  });

  assert.equal(status, 409);
  assert.equal(data.error, 'ARTICLE_REVISION_CONFLICT');
  assert.equal(data.currentRevision, 3);
});

test('postgresArticles maps PG SQLSTATE 42501 COAUTHOR_NOT_MEMBER to 403', async () => {
  const pool = makeMockPool(async (sql) => {
    if (sql.includes('FROM mf_community.article WHERE id')) {
      return { rows: [makeSampleArticleRow({ organization_id: ORG_ID })], rowCount: 1 };
    }
    if (sql.includes('is_article_org_space_member')) {
      return { rows: [{ ok: true }], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO mf_community.article_coauthor')) {
      const err = new Error('COAUTHOR_NOT_MEMBER');
      err.code = '42501';
      throw err;
    }
    return { rows: [], rowCount: 0 };
  });

  const [status, data] = await postgresArticles(pool, {
    route: 'coauthors/invite',
    method: 'POST',
    token: 'valid_token_123456',
    body: { articleId: ARTICLE_ID, coauthorId: OTHER_ID },
  });

  assert.equal(status, 403);
  assert.equal(data.error, 'COAUTHOR_NOT_MEMBER');
});

test('postgresArticles enforces context-note auth boundaries (401 unauth, 201 member, 403 non-author moderation)', async () => {
  const pool = makeMockPool(async (sql) => {
    if (sql.includes('get_unlisted_article_by_slug')) {
      return { rows: [makeSampleArticleRow()], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO mf_community.article_context_note')) {
      return {
        rows: [{
          id: NOTE_ID,
          article_id: ARTICLE_ID,
          author_id: ACTOR_ID,
          note_kind: 'CONTEXT',
          note_text: 'Added archival production note.',
          status: 'PROPOSED',
          moderated_by: null,
          moderated_at: null,
          created_at: '2026-12-28T00:00:00.000Z',
          updated_at: '2026-12-28T00:00:00.000Z',
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM mf_community.article_context_note cn')) {
      return {
        rows: [{ id: NOTE_ID, article_id: ARTICLE_ID, article_author_id: OTHER_ID }],
        rowCount: 1,
      };
    }
    if (sql.includes('public_search_profiles')) {
      return { rows: [{ account_id: ACTOR_ID, handle: 'alice', stage_name: 'Alice' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const [unauthStatus] = await postgresArticles(pool, {
    route: 'context-notes/create',
    method: 'POST',
    body: { slug: 'cinematography-notes', noteText: 'Added archival production note.' },
  });
  assert.equal(unauthStatus, 401);

  const [createStatus, createdData] = await postgresArticles(pool, {
    route: 'context-notes/create',
    method: 'POST',
    token: 'valid_token_123456',
    body: { slug: 'cinematography-notes', noteText: 'Added archival production note.' },
  });
  assert.equal(createStatus, 201);
  assert.equal(createdData.contextNote.status, 'PROPOSED');

  const [modStatus, modData] = await postgresArticles(pool, {
    route: 'context-notes/moderate',
    method: 'POST',
    token: 'valid_token_123456',
    body: { noteId: NOTE_ID, decision: 'PUBLISHED' },
  });
  assert.equal(modStatus, 403);
  assert.equal(modData.error, 'FORBIDDEN');
});

test('postgresArticles handles series ordering and cross-author slug disambiguation', async () => {
  const pool = makeMockPool(async (sql, params) => {
    if (sql.includes('get_unlisted_article_by_slug')) {
      assert.equal(params[0], 'shared-slug');
      assert.equal(params[1], 'bob');
      return { rows: [makeSampleArticleRow({ slug: 'shared-slug', series_id: SERIES_ID })], rowCount: 1 };
    }
    if (sql.includes('FROM mf_community.article_series WHERE id')) {
      return {
        rows: [{
          id: SERIES_ID,
          author_id: ACTOR_ID,
          slug: 'lighting-series',
          title: 'Lighting Series',
          description: 'Three parts',
          organization_id: null,
          subcommunity_id: null,
          created_at: '2026-12-28T00:00:00.000Z',
          updated_at: '2026-12-28T00:00:00.000Z',
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('WHERE series_id = $1')) {
      assert.match(sql, /ORDER BY series_position ASC NULLS LAST, published_at ASC NULLS LAST, created_at ASC, id ASC/);
      return {
        rows: [
          makeSampleArticleRow({ id: ARTICLE_ID, series_id: SERIES_ID, series_position: 1, title: 'Part 1' }),
          makeSampleArticleRow({ id: OTHER_ID, series_id: SERIES_ID, series_position: 2, title: 'Part 2' }),
        ],
        rowCount: 2,
      };
    }
    if (sql.includes('public_search_profiles')) {
      return { rows: [{ account_id: ACTOR_ID, handle: 'bob', stage_name: 'Bob' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const [status, data] = await postgresArticles(pool, {
    route: 'detail',
    method: 'GET',
    params: new URLSearchParams({ slug: 'shared-slug', authorHandle: '@Bob' }),
  });

  assert.equal(status, 200);
  assert.equal(data.series.slug, 'lighting-series');
  assert.deepEqual(data.seriesArticles.map(a => a.title), ['Part 1', 'Part 2']);
});

test('postgresArticles feeds query strictly PUBLISHED articles and emit valid RSS 2.0 & Atom 1.0 XML', async () => {
  const pool = makeMockPool(async (sql) => {
    if (sql.includes('FROM mf_community.article a')) {
      assert.match(sql, /a\.status = 'PUBLISHED'/);
      return {
        rows: [makeSampleArticleRow({ body_html: '<p>Hello &amp; <a href="https://example.com" rel="noopener noreferrer" target="_blank">world</a></p>' })],
        rowCount: 1,
      };
    }
    if (sql.includes('public_search_profiles')) {
      return { rows: [{ account_id: ACTOR_ID, handle: 'alice', stage_name: 'Alice' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const [rssStatus, rssXml, rssHeaders] = await postgresArticles(pool, {
    route: 'feed.rss',
    method: 'GET',
    params: new URLSearchParams({ tag: 'lighting' }),
  });
  assert.equal(rssStatus, 200);
  assert.equal(rssHeaders['content-type'], 'application/rss+xml; charset=utf-8');
  assert.match(rssXml, /<rss version="2\.0"/);
  assert.match(rssXml, /<content:encoded><!\[CDATA\[/);
  assert.match(rssXml, /<category>lighting<\/category>/);

  const [atomStatus, atomXml, atomHeaders] = await postgresArticles(pool, {
    route: 'feed.atom',
    method: 'GET',
    params: new URLSearchParams({ author: 'alice' }),
  });
  assert.equal(atomStatus, 200);
  assert.equal(atomHeaders['content-type'], 'application/atom+xml; charset=utf-8');
  assert.match(atomXml, /<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom">/);
  assert.match(atomXml, /<content type="html">/);
});

test('buildArticlesRssFeed and buildArticlesAtomFeed sanitize scripts & use PUBLIC_WEB_ORIGIN', () => {
  const rss = buildArticlesRssFeed({
    origin: 'https://manfund.example',
    articles: [{
      id: ARTICLE_ID,
      slug: 'safe-post',
      title: 'Safe Post',
      summary: 'Summary',
      bodyHtml: '<p>Hi</p><script>evil()</script>',
      authorHandle: 'alice',
      authorStageName: 'Alice',
      publishedAt: '2026-12-28T00:00:00.000Z',
      tags: ['craft'],
    }],
  });
  assert.match(rss, /https:\/\/manfund\.example\/articles\/safe-post\?author=alice/);
  assert.doesNotMatch(rss, /<script>/);

  const atom = buildArticlesAtomFeed({
    origin: 'https://manfund.example',
    articles: [{
      id: ARTICLE_ID,
      slug: 'safe-post',
      title: 'Safe Post',
      summary: 'Summary',
      bodyHtml: '<p>Hi</p><iframe src="https://evil.test"></iframe>',
      authorHandle: 'alice',
      authorStageName: 'Alice',
      publishedAt: '2026-12-28T00:00:00.000Z',
      tags: ['craft'],
    }],
  });
  assert.match(atom, /https:\/\/manfund\.example\/articles\/safe-post\?author=alice/);
  assert.doesNotMatch(atom, /iframe/);
});

test('articles-http supports 256 KiB JSON bodies, raw XML feeds, and ignores invalid optional tokens on public GET', async () => {
  const largeMarkdown = `# Long Form\n\n${'word '.repeat(18_000)}`; // > 90 KiB
  assert.ok(Buffer.byteLength(JSON.stringify({ title: 'Large Article', bodyMarkdown: largeMarkdown })) > 64 * 1024);

  const pool = makeMockPool(async (sql) => {
    if (sql.includes('INSERT INTO mf_community.article')) {
      return {
        rows: [makeSampleArticleRow({ title: 'Large Article', body_markdown: largeMarkdown })],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM mf_community.article a')) {
      return { rows: [makeSampleArticleRow()], rowCount: 1 };
    }
    if (sql.includes('public_search_profiles')) {
      return { rows: [{ account_id: ACTOR_ID, handle: 'alice', stage_name: 'Alice' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }, { failActor: false });

  const handler = createArticlesHttpHandler({ authPool: pool });
  const server = http.createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}/api/v1/articles`;

    // 1. OpenAPI JSON
    const oaRes = await fetch(`${base}/openapi.json`);
    assert.equal(oaRes.status, 200);
    const oaJson = await oaRes.json();
    assert.ok(oaJson.paths['/api/v1/articles/feed.rss']);

    // 2. > 64 KiB payload succeeds (256 KiB limit)
    const createRes = await fetch(`${base}/create`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer valid_token_123456',
      },
      body: JSON.stringify({
        title: 'Large Article',
        bodyMarkdown: largeMarkdown,
      }),
    });
    assert.equal(createRes.status, 201);

    // 3. Raw XML RSS & Atom feeds (not JSON-wrapped)
    const rssRes = await fetch(`${base}/feed.rss`);
    assert.equal(rssRes.status, 200);
    assert.equal(rssRes.headers.get('content-type'), 'application/rss+xml; charset=utf-8');
    const rssText = await rssRes.text();
    assert.ok(rssText.startsWith('<?xml version="1.0"'));

    const atomRes = await fetch(`${base}/feed.atom`);
    assert.equal(atomRes.status, 200);
    assert.equal(atomRes.headers.get('content-type'), 'application/atom+xml; charset=utf-8');
    const atomText = await atomRes.text();
    assert.ok(atomText.startsWith('<?xml version="1.0"'));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }

  // 4. Expired/invalid optional token on public GET list is ignored (returns 200, not 401)
  const expiredTokenPool = makeMockPool(async (sql) => {
    if (sql.includes('FROM mf_community.article a')) {
      return { rows: [makeSampleArticleRow()], rowCount: 1 };
    }
    if (sql.includes('public_search_profiles')) {
      return { rows: [{ account_id: ACTOR_ID, handle: 'alice', stage_name: 'Alice' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }, { failActor: true });

  const handler2 = createArticlesHttpHandler({ authPool: expiredTokenPool });
  const server2 = http.createServer((req, res) => {
    void handler2(req, res);
  });
  await new Promise(resolve => server2.listen(0, '127.0.0.1', resolve));

  try {
    const { port } = server2.address();
    const listRes = await fetch(`http://127.0.0.1:${port}/api/v1/articles/list`, {
      headers: { authorization: 'Bearer expired_token_123456' },
    });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.articles.length, 1);

    // But mine=1 with expired token still returns 401
    const mineRes = await fetch(`http://127.0.0.1:${port}/api/v1/articles/list?mine=1`, {
      headers: { authorization: 'Bearer expired_token_123456' },
    });
    assert.equal(mineRes.status, 401);
  } finally {
    await new Promise(resolve => server2.close(resolve));
  }
});
