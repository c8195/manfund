import { createHash } from 'node:crypto';
import {
  renderArticleMarkdown,
  stripBidiChars,
} from '../platform/markdown-safe.mjs';
import {
  ArticleValidationError,
  asOptionalUuid,
  asUuid,
  buildArticlesAtomFeed,
  buildArticlesRssFeed,
  M5_ARTICLE_ROUTES,
  parseStrictPositiveInt,
  resolvePublicWebOrigin,
  VALID_COAUTHOR_DECISIONS,
  VALID_CONTEXT_NOTE_STATUSES,
  validateArticleInput,
  validateContextNoteInput,
  validateSeriesInput,
} from './articles.mjs';

const digest = value => createHash('sha256').update(value).digest();

const OPTIONAL_AUTH_ROUTES = new Set([
  'list',
  'detail',
  'series',
  'context-notes',
  'feed.rss',
  'feed.atom',
]);

function normalizeSearchParams(params) {
  if (params instanceof URLSearchParams) return params;
  if (params && typeof params === 'object') {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) sp.set(k, String(v));
    }
    return sp;
  }
  return new URLSearchParams();
}

function mapPgError(err) {
  if (err instanceof ArticleValidationError) {
    return [err.status, { error: err.code, ...(err.extra || {}) }];
  }
  const rawMsg = String(err?.message || '').split('\n')[0].trim();
  const code = err?.code || '';

  if (rawMsg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (rawMsg.includes('COAUTHOR_NOT_MEMBER')) return [403, { error: 'COAUTHOR_NOT_MEMBER' }];
  if (rawMsg.includes('SELF_COAUTHOR_DENIED')) return [400, { error: 'SELF_COAUTHOR_DENIED' }];
  if (rawMsg.includes('BLOCKED_USER')) return [403, { error: 'BLOCKED_USER' }];
  if (rawMsg.includes('SERIES_UNPERMITTED')) return [403, { error: 'SERIES_UNPERMITTED' }];
  if (rawMsg.includes('IMMUTABLE_COAUTHOR_KEY')) return [403, { error: 'IMMUTABLE_COAUTHOR_KEY' }];
  if (rawMsg === 'NOT_FOUND' || rawMsg.endsWith('_NOT_FOUND')) {
    return [404, { error: rawMsg }];
  }
  if (code === '42501' || rawMsg.includes('FORBIDDEN')) {
    const safe = /^[A-Z0-9_]{3,64}$/.test(rawMsg) ? rawMsg : 'FORBIDDEN';
    return [403, { error: safe }];
  }
  if (code === '23505') {
    const constraint = String(err?.constraint || '');
    if (constraint.includes('canonical_url')) return [409, { error: 'CANONICAL_URL_CONFLICT' }];
    if (constraint.includes('slug')) return [409, { error: 'SLUG_CONFLICT' }];
    return [409, { error: 'CONFLICT' }];
  }
  if (
    code === '23514' ||
    code === '22023' ||
    code === '22P02' ||
    code === 'P0001' ||
    rawMsg.startsWith('INVALID_')
  ) {
    const safe = /^[A-Z0-9_]{3,64}$/.test(rawMsg) ? rawMsg : 'INVALID_REQUEST';
    return [400, { error: safe }];
  }
  if (code === '23503') return [400, { error: 'REFERENCE_NOT_FOUND' }];
  return [500, { error: 'ARTICLES_ERROR' }];
}

async function resolveCoauthorTargets(client, { coauthorIds, coauthorHandles } = {}) {
  const ids = [];
  const seen = new Set();

  if (Array.isArray(coauthorIds)) {
    for (const rawId of coauthorIds) {
      const id = asUuid(rawId, 'coauthor_id');
      if (!seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
  }

  if (Array.isArray(coauthorHandles)) {
    const cleanHandles = [];
    for (const rawHandle of coauthorHandles) {
      if (typeof rawHandle !== 'string') throw new ArticleValidationError(400, 'INVALID_COAUTHOR_HANDLE');
      const handle = stripBidiChars(rawHandle).trim().replace(/^@/, '').toLowerCase();
      if (!handle) continue;
      if (!cleanHandles.includes(handle)) cleanHandles.push(handle);
    }
    if (cleanHandles.length > 0) {
      const { rows } = await client.query(
        'SELECT account_id, handle FROM mf_profile.public_search_profiles WHERE lower(handle) = ANY($1::text[])',
        [cleanHandles],
      );
      const byHandle = new Map(rows.map(r => [String(r.handle).toLowerCase(), r.account_id]));
      for (const h of cleanHandles) {
        const resolved = byHandle.get(h);
        if (!resolved) throw new ArticleValidationError(404, 'COAUTHOR_NOT_FOUND', { handle: h });
        if (!seen.has(resolved)) {
          seen.add(resolved);
          ids.push(resolved);
        }
      }
    }
  }

  return ids;
}

async function assertCoauthorOrgSpaceMembership(client, { organizationId, subcommunityId, coauthorId }) {
  if (!organizationId && !subcommunityId) return;
  const { rows: [row] } = await client.query(
    'SELECT mf_community.is_article_org_space_member($1::uuid, $2::uuid, $3::uuid) AS ok',
    [organizationId ?? null, subcommunityId ?? null, coauthorId],
  );
  if (!row?.ok) {
    throw new ArticleValidationError(403, 'COAUTHOR_NOT_MEMBER');
  }
}

async function assertCoauthorsOrgSpaceMembership(client, { organizationId, subcommunityId, coauthorIds }) {
  if ((!organizationId && !subcommunityId) || !Array.isArray(coauthorIds) || coauthorIds.length === 0) return;
  const uniqueIds = [...new Set(coauthorIds)];
  const { rows } = await client.query(
    `SELECT cid, mf_community.is_article_org_space_member($1::uuid, $2::uuid, cid) AS ok
     FROM pg_catalog.unnest($3::uuid[]) AS cid
     WHERE cid = ANY($3::uuid[])`,
    [organizationId ?? null, subcommunityId ?? null, uniqueIds],
  );
  if (rows.length < uniqueIds.length || rows.some(r => !r.ok)) {
    throw new ArticleValidationError(403, 'COAUTHOR_NOT_MEMBER');
  }
}

async function loadProfilesMap(client, accountIds) {
  const uniqueIds = [...new Set(accountIds.filter(Boolean))];
  const map = new Map();
  if (uniqueIds.length === 0) return map;
  const { rows } = await client.query(
    'SELECT account_id, handle, stage_name FROM mf_profile.public_search_profiles WHERE account_id = ANY($1::uuid[])',
    [uniqueIds],
  );
  for (const r of rows) {
    map.set(r.account_id, r);
  }
  return map;
}

async function hydrateArticles(client, rows, { actorId = null, includeBody = false } = {}) {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const articleIds = rows.map(r => r.id);
  const authorIds = rows.map(r => r.author_id);
  const seriesIds = [...new Set(rows.map(r => r.series_id).filter(Boolean))];
  const orgIds = [...new Set(rows.map(r => r.organization_id).filter(Boolean))];
  const spaceIds = [...new Set(rows.map(r => r.subcommunity_id).filter(Boolean))];

  // 1. Co-authors
  const { rows: coauthorRows } = await client.query(
    `SELECT article_id, coauthor_id, status, created_at
     FROM mf_community.article_coauthor
     WHERE article_id = ANY($1::uuid[])
     ORDER BY created_at ASC, coauthor_id ASC`,
    [articleIds],
  );
  const coauthorAccountIds = coauthorRows.map(c => c.coauthor_id);
  const profilesByAccount = await loadProfilesMap(client, [...authorIds, ...coauthorAccountIds]);

  const coauthorsByArticle = new Map();
  for (const c of coauthorRows) {
    const prof = profilesByAccount.get(c.coauthor_id);
    const list = coauthorsByArticle.get(c.article_id) ?? [];
    list.push({
      coauthorId: c.coauthor_id,
      handle: prof?.handle ?? null,
      stageName: prof?.stage_name ?? null,
      status: c.status,
      createdAt: c.created_at,
    });
    coauthorsByArticle.set(c.article_id, list);
  }

  // 2. Series metadata
  const seriesById = new Map();
  if (seriesIds.length > 0) {
    const { rows: sRows } = await client.query(
      'SELECT id, author_id, slug, title, description, organization_id, subcommunity_id FROM mf_community.article_series WHERE id = ANY($1::uuid[])',
      [seriesIds],
    );
    for (const s of sRows) seriesById.set(s.id, s);
  }

  // 3. Organization & space display metadata
  const orgById = new Map();
  if (orgIds.length > 0) {
    const { rows: oRows } = await client.query(
      'SELECT id, display_name FROM mf_orgs.org_profile WHERE id = ANY($1::uuid[])',
      [orgIds],
    );
    for (const o of oRows) orgById.set(o.id, o);
  }

  const spaceById = new Map();
  if (spaceIds.length > 0) {
    const { rows: spRows } = await client.query(
      'SELECT id, slug, display_name FROM mf_community.subcommunity WHERE id = ANY($1::uuid[])',
      [spaceIds],
    );
    for (const sp of spRows) spaceById.set(sp.id, sp);
  }

  // 4. M7 Rich Media cover hydration (via SECURITY DEFINER RPC)
  const coverArticleIds = rows.filter(r => r.cover_media_id).map(r => r.id);
  const coverMediaByArticle = new Map();
  if (coverArticleIds.length > 0) {
    const { rows: cmRows } = await client.query(
      'SELECT aid AS article_id, mf_community.get_article_cover_media(aid) AS cover_media FROM pg_catalog.unnest($1::uuid[]) AS aid',
      [coverArticleIds],
    );
    for (const cm of cmRows) {
      if (cm.cover_media) coverMediaByArticle.set(cm.article_id, cm.cover_media);
    }
  }

  return rows.map((row) => {
    const authorProf = profilesByAccount.get(row.author_id);
    const s = row.series_id ? seriesById.get(row.series_id) : null;
    const org = row.organization_id ? orgById.get(row.organization_id) : null;
    const space = row.subcommunity_id ? spaceById.get(row.subcommunity_id) : null;
    const allCoauthors = coauthorsByArticle.get(row.id) ?? [];
    const viewerIsAuthor = Boolean(actorId && row.author_id === actorId);
    const viewerCoauthor = actorId ? allCoauthors.find(c => c.coauthorId === actorId) : null;
    const visibleCoauthors = (viewerIsAuthor || viewerCoauthor)
      ? allCoauthors
      : allCoauthors.filter(c => c.status === 'ACCEPTED');

    const base = {
      id: row.id,
      authorId: row.author_id,
      authorHandle: authorProf?.handle ?? null,
      authorStageName: authorProf?.stage_name ?? null,
      organizationId: row.organization_id ?? null,
      organizationName: org?.display_name ?? null,
      subcommunityId: row.subcommunity_id ?? null,
      subcommunitySlug: space?.slug ?? null,
      subcommunityName: space?.display_name ?? null,
      seriesId: row.series_id ?? null,
      seriesSlug: s?.slug ?? null,
      seriesTitle: s?.title ?? null,
      seriesPosition: row.series_position !== null && row.series_position !== undefined
        ? Number(row.series_position)
        : null,
      slug: row.slug,
      title: row.title,
      summary: row.summary ?? '',
      tags: Array.isArray(row.tags) ? row.tags : [],
      canonicalUrl: row.canonical_url ?? null,
      coverImageUrl: row.cover_image_url ?? null,
      coverMediaId: row.cover_media_id ?? null,
      coverMedia: coverMediaByArticle.get(row.id) ?? null,
      aiDisclosureLevel: row.ai_disclosure_level ?? 'NONE',
      status: row.status,
      readingTimeMinutes: Number(row.reading_time_minutes ?? 1),
      wordCount: Number(row.word_count ?? 0),
      revision: Number(row.revision ?? 1),
      publishedAt: row.published_at ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at ?? row.created_at,
      editedAt: row.edited_at ?? null,
      coauthors: visibleCoauthors,
    };

    if (includeBody) {
      let bodyHtml = row.body_html ?? '';
      let toc = Array.isArray(row.toc_json) ? row.toc_json : [];
      if (!bodyHtml && row.body_markdown) {
        const rendered = renderArticleMarkdown(row.body_markdown);
        bodyHtml = rendered.html;
        toc = rendered.toc;
      }
      return {
        ...base,
        bodyMarkdown: row.body_markdown,
        bodyHtml,
        toc,
        viewerIsAuthor,
        viewerCoauthorStatus: viewerCoauthor?.status ?? null,
      };
    }

    return base;
  });
}

async function resolveArticleForDetail(client, { id, slug, authorHandle }) {
  if (id) {
    const cleanId = asUuid(id, 'article_id');
    const { rows: [row] } = await client.query(
      'SELECT * FROM mf_community.article WHERE id = $1',
      [cleanId],
    );
    return row ?? null;
  }

  if (!slug || typeof slug !== 'string') {
    throw new ArticleValidationError(400, 'ARTICLE_IDENTIFIER_REQUIRED');
  }
  const cleanSlug = stripBidiChars(slug).trim().toLowerCase();
  if (!cleanSlug) {
    throw new ArticleValidationError(400, 'INVALID_SLUG');
  }
  const cleanAuthor = authorHandle
    ? stripBidiChars(String(authorHandle)).trim().replace(/^@/, '').toLowerCase()
    : null;

  const { rows: [row] } = await client.query(
    'SELECT * FROM mf_community.get_unlisted_article_by_slug($1, $2)',
    [cleanSlug, cleanAuthor || null],
  );
  return row ?? null;
}

async function queryPublishedFeedArticles(client, params) {
  const rawTag = params.get('tag');
  const tag = rawTag ? stripBidiChars(rawTag).trim().replace(/^#/, '').toLowerCase() : null;
  const rawSeries = params.get('series') ?? params.get('seriesSlug');
  const seriesSlug = rawSeries ? stripBidiChars(rawSeries).trim().toLowerCase() : null;
  const rawAuthor = params.get('author') ?? params.get('authorHandle');
  const authorHandle = rawAuthor ? stripBidiChars(rawAuthor).trim().replace(/^@/, '').toLowerCase() : null;
  const rawLimit = params.get('limit');
  const limit = rawLimit !== null ? Math.min(50, parseStrictPositiveInt(rawLimit, 'INVALID_LIMIT')) : 25;

  const conditions = ["a.status = 'PUBLISHED'"];
  const values = [];
  const pushParam = (val) => {
    values.push(val);
    return `$${values.length}`;
  };

  if (tag) {
    const pTag = pushParam(tag);
    conditions.push(`${pTag} = ANY(a.tags)`);
  }
  let seriesJoin = '';
  if (seriesSlug) {
    const pSeries = pushParam(seriesSlug);
    seriesJoin = 'JOIN mf_community.article_series s_filter ON s_filter.id = a.series_id';
    conditions.push(`s_filter.slug = ${pSeries}`);
  }
  let authorJoin = '';
  if (authorHandle) {
    const pAuthor = pushParam(authorHandle);
    authorJoin = 'JOIN mf_profile.public_search_profiles apsp ON apsp.account_id = a.author_id';
    conditions.push(`lower(apsp.handle) = ${pAuthor}`);
  }

  const pLimit = pushParam(limit);
  const { rows } = await client.query(
    `SELECT a.*
     FROM mf_community.article a
     ${seriesJoin}
     ${authorJoin}
     WHERE ${conditions.join(' AND ')}
     ORDER BY a.published_at DESC NULLS LAST, a.created_at DESC, a.id ASC
     LIMIT ${pLimit}`,
    values,
  );

  const hydrated = await hydrateArticles(client, rows, { actorId: null, includeBody: true });
  return { articles: hydrated, tag, seriesSlug, authorHandle };
}

export async function postgresArticles(
  pool,
  { route, method, body = {}, token, params = new URLSearchParams() } = {},
) {
  if (!M5_ARTICLE_ROUTES.has(route) || route === 'openapi.json') {
    return [404, { error: 'NOT_FOUND' }];
  }
  if (!pool) {
    return [503, { error: 'ARTICLES_UNAVAILABLE' }];
  }

  const normalizedMethod = (method || 'GET').toUpperCase();
  const searchParams = normalizeSearchParams(params);
  const isFeedRoute = route === 'feed.rss' || route === 'feed.atom';
  const mineRequested = ['1', 'true'].includes(String(searchParams.get('mine') || '').toLowerCase());
  const isOptionalAuth = OPTIONAL_AUTH_ROUTES.has(route) && !mineRequested;

  if (!isFeedRoute && !token && !isOptionalAuth) {
    return [401, { error: 'UNAUTHORIZED' }];
  }
  if (!isFeedRoute && token && !/^[A-Za-z0-9_-]+$/.test(token)) {
    if (!isOptionalAuth) {
      return [401, { error: 'UNAUTHORIZED' }];
    }
  }

  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '3s'");

    let actorId = null;
    if (!isFeedRoute && token && /^[A-Za-z0-9_-]+$/.test(token)) {
      const bearerHash = digest(token);
      if (isOptionalAuth) {
        await client.query('SAVEPOINT optional_actor');
        try {
          await client.query("SELECT pg_catalog.set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
          const { rows: [actorRow] } = await client.query(
            'SELECT mf_engagements.require_active_actor($1) AS account_id',
            [bearerHash],
          );
          actorId = actorRow?.account_id ?? null;
          await client.query('RELEASE SAVEPOINT optional_actor');
        } catch {
          await client.query('ROLLBACK TO SAVEPOINT optional_actor');
          await client.query('RELEASE SAVEPOINT optional_actor');
          actorId = null;
        }
      } else {
        await client.query("SELECT pg_catalog.set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
        const { rows: [actorRow] } = await client.query(
          'SELECT mf_engagements.require_active_actor($1) AS account_id',
          [bearerHash],
        );
        actorId = actorRow?.account_id ?? null;
        if (!actorId) throw new ArticleValidationError(401, 'UNAUTHORIZED');
      }
    }

    await client.query(
      "SELECT pg_catalog.set_config('manfund.account_id', $1, true)",
      [actorId ?? ''],
    );

    const result = await dispatchArticlesRoute(client, {
      actorId,
      route,
      method: normalizedMethod,
      body: body || {},
      params: searchParams,
    });

    await client.query('COMMIT');
    return result;
  } catch (err) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discard = true;
      }
    }
    return mapPgError(err);
  } finally {
    client?.release(discard);
  }
}

async function dispatchArticlesRoute(client, { actorId, route, method, body, params }) {
  // ── 1. Public RSS 2.0 & Atom 1.0 Feeds ──────────────────────────────────────
  if (route === 'feed.rss' && method === 'GET') {
    const { articles, tag, seriesSlug, authorHandle } = await queryPublishedFeedArticles(client, params);
    const origin = resolvePublicWebOrigin();
    const xml = buildArticlesRssFeed({ origin, articles, tag, seriesSlug, authorHandle });
    return [200, xml, { 'content-type': 'application/rss+xml; charset=utf-8' }];
  }

  if (route === 'feed.atom' && method === 'GET') {
    const { articles, tag, seriesSlug, authorHandle } = await queryPublishedFeedArticles(client, params);
    const origin = resolvePublicWebOrigin();
    const xml = buildArticlesAtomFeed({ origin, articles, tag, seriesSlug, authorHandle });
    return [200, xml, { 'content-type': 'application/atom+xml; charset=utf-8' }];
  }

  // ── 2. List Articles ────────────────────────────────────────────────────────
  if (route === 'list' && method === 'GET') {
    const mine = ['1', 'true'].includes(String(params.get('mine') || '').toLowerCase());
    if (mine && !actorId) {
      throw new ArticleValidationError(401, 'UNAUTHORIZED');
    }

    const rawTag = params.get('tag');
    const tag = rawTag ? stripBidiChars(rawTag).trim().replace(/^#/, '').toLowerCase() : null;
    const rawSeries = params.get('seriesSlug') ?? params.get('series');
    const seriesSlug = rawSeries ? stripBidiChars(rawSeries).trim().toLowerCase() : null;
    const rawAuthor = params.get('authorHandle') ?? params.get('author');
    const authorHandle = rawAuthor ? stripBidiChars(rawAuthor).trim().replace(/^@/, '').toLowerCase() : null;
    const organizationId = asOptionalUuid(params.get('organizationId'), 'organization_id');
    const subcommunityId = asOptionalUuid(params.get('subcommunityId'), 'subcommunity_id');
    const rawStatus = params.get('status');
    const q = stripBidiChars(params.get('q') ?? '').trim();

    const rawLimit = params.get('limit');
    const limit = rawLimit !== null ? parseStrictPositiveInt(rawLimit, 'INVALID_LIMIT') : 20;
    if (limit > 50) throw new ArticleValidationError(400, 'INVALID_LIMIT');

    let cursorTs = null;
    let cursorId = null;
    const rawCursor = params.get('cursor');
    if (rawCursor) {
      const parts = rawCursor.split('|');
      const rawTs = String(parts[0] || '').trim();
      const ms = Date.parse(rawTs);
      if (!rawTs || !Number.isFinite(ms)) {
        throw new ArticleValidationError(400, 'INVALID_CURSOR');
      }
      cursorTs = /^\d{4}-\d{2}-\d{2}T/.test(rawTs) ? rawTs : new Date(ms).toISOString();
      if (parts[1]) cursorId = asUuid(parts[1], 'cursor');
    }

    const conditions = [];
    const values = [];
    const pushParam = (val) => {
      values.push(val);
      return `$${values.length}`;
    };

    if (mine) {
      const pActor = pushParam(actorId);
      conditions.push(`(a.author_id = ${pActor} OR mf_community.is_accepted_coauthor(a.id, ${pActor}))`);
      if (rawStatus) {
        const cleanStatus = String(rawStatus).trim().toUpperCase();
        if (!['DRAFT', 'PUBLISHED', 'UNLISTED', 'ARCHIVED'].includes(cleanStatus)) {
          throw new ArticleValidationError(400, 'INVALID_STATUS');
        }
        const pSt = pushParam(cleanStatus);
        conditions.push(`a.status = ${pSt}`);
      }
    } else {
      conditions.push("a.status = 'PUBLISHED'");
    }

    if (actorId && !mine) {
      const pActor = pushParam(actorId);
      conditions.push(`NOT mf_community.is_author_blocked_for_viewer(a.author_id, ${pActor})`);
    }

    if (tag) {
      const pTag = pushParam(tag);
      conditions.push(`${pTag} = ANY(a.tags)`);
    }

    let seriesJoin = '';
    if (seriesSlug) {
      const pSeries = pushParam(seriesSlug);
      seriesJoin = 'JOIN mf_community.article_series s_filter ON s_filter.id = a.series_id';
      conditions.push(`s_filter.slug = ${pSeries}`);
    }

    let authorJoin = '';
    if (authorHandle) {
      const pAuthor = pushParam(authorHandle);
      authorJoin = 'JOIN mf_profile.public_search_profiles apsp ON apsp.account_id = a.author_id';
      conditions.push(`lower(apsp.handle) = ${pAuthor}`);
    }

    if (organizationId) {
      const pOrg = pushParam(organizationId);
      conditions.push(`a.organization_id = ${pOrg}`);
    }
    if (subcommunityId) {
      const pSpace = pushParam(subcommunityId);
      conditions.push(`a.subcommunity_id = ${pSpace}`);
    }
    if (q) {
      const pQ = pushParam(q);
      const pLike = pushParam(`%${q.replace(/[\\%_]/g, c => `\\${c}`)}%`);
      conditions.push(`(a.search_document @@ pg_catalog.plainto_tsquery('simple'::regconfig, ${pQ}) OR a.title ILIKE ${pLike} ESCAPE '\\' OR a.summary ILIKE ${pLike} ESCAPE '\\')`);
    }

    if (cursorTs) {
      const pTs = pushParam(cursorTs);
      if (cursorId) {
        const pId = pushParam(cursorId);
        conditions.push(`(coalesce(a.published_at, a.created_at), a.id) < (${pTs}::timestamptz, ${pId}::uuid)`);
      } else {
        conditions.push(`coalesce(a.published_at, a.created_at) < ${pTs}::timestamptz`);
      }
    }

    const pFetch = pushParam(limit + 1);
    const { rows } = await client.query(
      `SELECT a.*,
              to_char(coalesce(a.published_at, a.created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts
       FROM mf_community.article a
       ${seriesJoin}
       ${authorJoin}
       WHERE ${conditions.join(' AND ')}
       ORDER BY coalesce(a.published_at, a.created_at) DESC, a.id DESC
       LIMIT ${pFetch}`,
      values,
    );

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const articles = await hydrateArticles(client, sliced, { actorId, includeBody: false });
    const nextCursor = hasMore && sliced.length > 0
      ? `${sliced[sliced.length - 1].cursor_ts}|${sliced[sliced.length - 1].id}`
      : null;

    return [200, { articles, nextCursor }];
  }

  // ── 3. Article Detail ───────────────────────────────────────────────────────
  if (route === 'detail' && method === 'GET') {
    const id = params.get('id');
    const slug = params.get('slug');
    const authorHandle = params.get('authorHandle') ?? params.get('author');

    const row = await resolveArticleForDetail(client, { id, slug, authorHandle });
    if (!row) {
      throw new ArticleValidationError(404, 'ARTICLE_NOT_FOUND');
    }

    const [article] = await hydrateArticles(client, [row], { actorId, includeBody: true });

    let series = null;
    let seriesArticles = [];
    if (row.series_id) {
      const { rows: [sRow] } = await client.query(
        'SELECT id, author_id, slug, title, description, organization_id, subcommunity_id, created_at, updated_at FROM mf_community.article_series WHERE id = $1',
        [row.series_id],
      );
      if (sRow) {
        series = {
          id: sRow.id,
          authorId: sRow.author_id,
          slug: sRow.slug,
          title: sRow.title,
          description: sRow.description ?? '',
          organizationId: sRow.organization_id ?? null,
          subcommunityId: sRow.subcommunity_id ?? null,
          createdAt: sRow.created_at,
          updatedAt: sRow.updated_at ?? sRow.created_at,
        };
        const { rows: saRows } = await client.query(
          `SELECT id, author_id, slug, title, series_position, status, published_at, created_at, reading_time_minutes
           FROM mf_community.article
           WHERE series_id = $1
             AND (
               status = 'PUBLISHED'
               OR author_id = $2
               OR mf_community.is_accepted_coauthor(id, $2)
             )
           ORDER BY series_position ASC NULLS LAST, published_at ASC NULLS LAST, created_at ASC, id ASC`,
          [row.series_id, actorId],
        );
        const saProfiles = await loadProfilesMap(client, saRows.map(r => r.author_id));
        seriesArticles = saRows.map(r => ({
          id: r.id,
          slug: r.slug,
          title: r.title,
          authorId: r.author_id,
          authorHandle: saProfiles.get(r.author_id)?.handle ?? null,
          seriesPosition: r.series_position !== null && r.series_position !== undefined ? Number(r.series_position) : null,
          status: r.status,
          publishedAt: r.published_at ?? null,
          readingTimeMinutes: Number(r.reading_time_minutes ?? 1),
        }));
      }
    }

    const { rows: noteRows } = await client.query(
      `SELECT id, article_id, author_id, note_kind, note_text, status, moderated_by, moderated_at, created_at, updated_at
       FROM mf_community.article_context_note
       WHERE article_id = $1
       ORDER BY CASE status WHEN 'PUBLISHED' THEN 0 WHEN 'PROPOSED' THEN 1 ELSE 2 END, created_at ASC`,
      [row.id],
    );
    const noteProfiles = await loadProfilesMap(client, noteRows.map(n => n.author_id));
    const contextNotes = noteRows.map(n => {
      const prof = noteProfiles.get(n.author_id);
      return {
        id: n.id,
        articleId: n.article_id,
        authorId: n.author_id,
        authorHandle: prof?.handle ?? null,
        authorStageName: prof?.stage_name ?? null,
        noteKind: n.note_kind ?? 'CONTEXT',
        noteText: n.note_text,
        status: n.status,
        moderatedBy: n.moderated_by ?? null,
        moderatedAt: n.moderated_at ?? null,
        createdAt: n.created_at,
        updatedAt: n.updated_at ?? n.created_at,
      };
    });

    return [200, {
      article,
      coauthors: article.coauthors,
      series,
      seriesArticles,
      contextNotes,
    }];
  }

  // ── 4. Preview Markdown (Authenticated) ─────────────────────────────────────
  if (route === 'preview' && method === 'POST') {
    if (!actorId) throw new ArticleValidationError(401, 'UNAUTHORIZED');
    const raw = body.bodyMarkdown ?? '';
    if (typeof raw !== 'string' || raw.length > 100_000) {
      throw new ArticleValidationError(400, 'INVALID_BODY');
    }
    const rendered = renderArticleMarkdown(raw);
    return [200, {
      html: rendered.html,
      toc: rendered.toc,
      readingTimeMinutes: rendered.readingTimeMinutes,
      wordCount: rendered.wordCount,
      bidiStripped: rendered.bidiStripped,
    }];
  }

  // ── 5. Create Article ───────────────────────────────────────────────────────
  if (route === 'create' && method === 'POST') {
    if (!actorId) throw new ArticleValidationError(401, 'UNAUTHORIZED');
    const v = validateArticleInput(body, { isUpdate: false });
    const coauthorIds = await resolveCoauthorTargets(client, {
      coauthorIds: body.coauthorIds,
      coauthorHandles: body.coauthorHandles,
    });

    if (v.organizationId || v.subcommunityId) {
      const { rows: [mem] } = await client.query(
        'SELECT mf_community.is_article_org_space_member($1::uuid, $2::uuid, $3::uuid) AS ok',
        [v.organizationId, v.subcommunityId, actorId],
      );
      if (!mem?.ok) {
        throw new ArticleValidationError(403, 'FORBIDDEN');
      }
    }

    for (const cid of coauthorIds) {
      if (cid === actorId) throw new ArticleValidationError(400, 'SELF_COAUTHOR_DENIED');
    }
    await assertCoauthorsOrgSpaceMembership(client, {
      organizationId: v.organizationId,
      subcommunityId: v.subcommunityId,
      coauthorIds,
    });

    if (v.coverMediaId) {
      await client.query('SELECT mf_uploads.assert_media_attachable($1::uuid)', [v.coverMediaId]);
    }

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.article (
         author_id, series_id, organization_id, subcommunity_id,
         slug, title, summary, body_markdown, body_html, toc_json,
         reading_time_minutes, word_count, series_position, tags,
         canonical_url, cover_image_url, cover_media_id, ai_disclosure_level, status,
         published_at
       ) VALUES (
         $1, $2, $3, $4,
         $5, $6, $7, $8, $9, $10::jsonb,
         $11, $12, $13, $14::text[],
         $15, $16, $17, $18, $19,
         CASE WHEN $19 = 'PUBLISHED' THEN pg_catalog.clock_timestamp() ELSE NULL END
       )
       RETURNING *`,
      [
        actorId,
        v.seriesId,
        v.organizationId,
        v.subcommunityId,
        v.slug,
        v.title,
        v.summary,
        v.bodyMarkdown,
        v.bodyHtml,
        JSON.stringify(v.toc),
        v.readingTimeMinutes,
        v.wordCount,
        v.seriesPosition,
        v.tags,
        v.canonicalUrl,
        v.coverImageUrl,
        v.coverMediaId,
        v.aiDisclosureLevel,
        v.status,
      ],
    );

    if (coauthorIds.length > 0) {
      await client.query(
        `INSERT INTO mf_community.article_coauthor (article_id, coauthor_id, status)
         SELECT $1, cid, 'INVITED'
         FROM pg_catalog.unnest($2::uuid[]) AS cid
         ON CONFLICT (article_id, coauthor_id) DO NOTHING`,
        [created.id, coauthorIds],
      );
    }

    const [article] = await hydrateArticles(client, [created], { actorId, includeBody: true });
    return [201, { article, coauthors: article.coauthors }];
  }

  // ── 6. Update Article ───────────────────────────────────────────────────────
  if (route === 'update' && method === 'POST') {
    if (!actorId) throw new ArticleValidationError(401, 'UNAUTHORIZED');
    const articleId = asUuid(body.articleId ?? body.id, 'article_id');
    const { rows: [existing] } = await client.query(
      'SELECT * FROM mf_community.article WHERE id = $1 FOR UPDATE',
      [articleId],
    );
    if (!existing) throw new ArticleValidationError(404, 'ARTICLE_NOT_FOUND');
    if (existing.author_id !== actorId) throw new ArticleValidationError(403, 'FORBIDDEN');

    if (body.expectedRevision !== undefined && body.expectedRevision !== null) {
      const expectedRev = parseStrictPositiveInt(body.expectedRevision, 'INVALID_EXPECTED_REVISION');
      if (Number(existing.revision ?? 1) !== expectedRev) {
        throw new ArticleValidationError(409, 'ARTICLE_REVISION_CONFLICT', {
          currentRevision: Number(existing.revision ?? 1),
        });
      }
    }

    const v = validateArticleInput(body, { isUpdate: true, existing });
    const coauthorIds = (body.coauthorIds !== undefined || body.coauthorHandles !== undefined)
      ? await resolveCoauthorTargets(client, {
          coauthorIds: body.coauthorIds,
          coauthorHandles: body.coauthorHandles,
        })
      : [];

    for (const cid of coauthorIds) {
      if (cid === actorId) throw new ArticleValidationError(400, 'SELF_COAUTHOR_DENIED');
    }
    await assertCoauthorsOrgSpaceMembership(client, {
      organizationId: v.organizationId,
      subcommunityId: v.subcommunityId,
      coauthorIds,
    });

    if (body.coverMediaId !== undefined && v.coverMediaId !== null) {
      await client.query('SELECT mf_uploads.assert_media_attachable($1::uuid)', [v.coverMediaId]);
    }

    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.article
       SET series_id = $2,
           organization_id = $3,
           subcommunity_id = $4,
           slug = $5,
           title = $6,
           summary = $7,
           body_markdown = $8,
           body_html = $9,
           toc_json = $10::jsonb,
           reading_time_minutes = $11,
           word_count = $12,
           series_position = $13,
           tags = $14::text[],
           canonical_url = $15,
           cover_image_url = $16,
           cover_media_id = $17,
           ai_disclosure_level = $18,
           status = $19,
           published_at = CASE
             WHEN $19 = 'PUBLISHED' AND published_at IS NULL THEN pg_catalog.clock_timestamp()
             ELSE published_at
           END,
           revision = revision + 1,
           edited_at = pg_catalog.clock_timestamp(),
           updated_at = pg_catalog.clock_timestamp()
       WHERE id = $1 AND author_id = $20
       RETURNING *`,
      [
        articleId,
        v.seriesId,
        v.organizationId,
        v.subcommunityId,
        v.slug,
        v.title,
        v.summary,
        v.bodyMarkdown,
        v.bodyHtml,
        JSON.stringify(v.toc),
        v.readingTimeMinutes,
        v.wordCount,
        v.seriesPosition,
        v.tags,
        v.canonicalUrl,
        v.coverImageUrl,
        v.coverMediaId,
        v.aiDisclosureLevel,
        v.status,
        actorId,
      ],
    );

    if (coauthorIds.length > 0) {
      await client.query(
        `INSERT INTO mf_community.article_coauthor (article_id, coauthor_id, status)
         SELECT $1, cid, 'INVITED'
         FROM pg_catalog.unnest($2::uuid[]) AS cid
         ON CONFLICT (article_id, coauthor_id) DO NOTHING`,
        [articleId, coauthorIds],
      );
    }

    const [article] = await hydrateArticles(client, [updated], { actorId, includeBody: true });
    return [200, { article, coauthors: article.coauthors }];
  }

  // ── 7. Delete / Archive Article ─────────────────────────────────────────────
  if (route === 'delete' && method === 'POST') {
    if (!actorId) throw new ArticleValidationError(401, 'UNAUTHORIZED');
    const articleId = asUuid(body.articleId ?? body.id, 'article_id');
    const hardDelete = body.hardDelete === true;

    const { rows: [existing] } = await client.query(
      'SELECT id, author_id, status FROM mf_community.article WHERE id = $1',
      [articleId],
    );
    if (!existing) throw new ArticleValidationError(404, 'ARTICLE_NOT_FOUND');
    if (existing.author_id !== actorId) throw new ArticleValidationError(403, 'FORBIDDEN');

    if (hardDelete) {
      await client.query(
        'DELETE FROM mf_community.article WHERE id = $1 AND author_id = $2',
        [articleId, actorId],
      );
      return [200, { deleted: true, archived: false, articleId }];
    }

    await client.query(
      `UPDATE mf_community.article
       SET status = 'ARCHIVED', updated_at = pg_catalog.clock_timestamp()
       WHERE id = $1 AND author_id = $2`,
      [articleId, actorId],
    );
    return [200, { deleted: true, archived: true, articleId }];
  }

  // ── 8. Series List & Upsert ─────────────────────────────────────────────────
  if (route === 'series' && method === 'GET') {
    const mine = ['1', 'true'].includes(String(params.get('mine') || '').toLowerCase());
    if (mine && !actorId) {
      throw new ArticleValidationError(401, 'UNAUTHORIZED');
    }
    const rawSlug = params.get('slug');
    const slug = rawSlug ? stripBidiChars(rawSlug).trim().toLowerCase() : null;
    const rawAuthor = params.get('authorHandle') ?? params.get('author');
    const authorHandle = rawAuthor ? stripBidiChars(rawAuthor).trim().replace(/^@/, '').toLowerCase() : null;
    const seriesId = asOptionalUuid(params.get('seriesId'), 'series_id');

    const conditions = [];
    const values = [];
    const pushParam = (v) => {
      values.push(v);
      return `$${values.length}`;
    };

    if (mine) {
      const pActor = pushParam(actorId);
      conditions.push(`s.author_id = ${pActor}`);
    }
    if (seriesId) {
      const pId = pushParam(seriesId);
      conditions.push(`s.id = ${pId}`);
    }
    if (slug) {
      const pSlug = pushParam(slug);
      conditions.push(`s.slug = ${pSlug}`);
    }
    let authorJoin = '';
    if (authorHandle) {
      const pAuthor = pushParam(authorHandle);
      authorJoin = 'JOIN mf_profile.public_search_profiles apsp ON apsp.account_id = s.author_id';
      conditions.push(`lower(apsp.handle) = ${pAuthor}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows: seriesRows } = await client.query(
      `SELECT s.*
       FROM mf_community.article_series s
       ${authorJoin}
       ${whereClause}
       ORDER BY s.updated_at DESC, s.created_at DESC
       LIMIT 50`,
      values,
    );

    const sIds = seriesRows.map(s => s.id);
    const authorProfiles = await loadProfilesMap(client, seriesRows.map(s => s.author_id));
    const articlesBySeries = new Map();

    if (sIds.length > 0) {
      const { rows: articleRows } = await client.query(
        `SELECT *
         FROM mf_community.article
         WHERE series_id = ANY($1::uuid[])
           AND (${mine ? 'author_id = $2' : "status = 'PUBLISHED'"})
         ORDER BY series_position ASC NULLS LAST, published_at ASC NULLS LAST, created_at ASC, id ASC`,
        mine ? [sIds, actorId] : [sIds],
      );
      const hydrated = await hydrateArticles(client, articleRows, { actorId, includeBody: false });
      for (const art of hydrated) {
        const list = articlesBySeries.get(art.seriesId) ?? [];
        list.push(art);
        articlesBySeries.set(art.seriesId, list);
      }
    }

    const seriesList = seriesRows.map(s => {
      const prof = authorProfiles.get(s.author_id);
      return {
        id: s.id,
        authorId: s.author_id,
        authorHandle: prof?.handle ?? null,
        authorStageName: prof?.stage_name ?? null,
        slug: s.slug,
        title: s.title,
        description: s.description ?? '',
        organizationId: s.organization_id ?? null,
        subcommunityId: s.subcommunity_id ?? null,
        articles: articlesBySeries.get(s.id) ?? [],
        createdAt: s.created_at,
        updatedAt: s.updated_at ?? s.created_at,
      };
    });

    const selectedSeries = seriesList.length > 0 && (seriesId || slug) ? seriesList[0] : null;
    return [200, {
      series: seriesList,
      selectedSeries,
      articles: selectedSeries ? selectedSeries.articles : [],
    }];
  }

  if (route === 'series/upsert' && method === 'POST') {
    if (!actorId) throw new ArticleValidationError(401, 'UNAUTHORIZED');
    const seriesId = asOptionalUuid(body.seriesId ?? body.id, 'series_id');
    const v = validateSeriesInput(body);

    if (v.organizationId || v.subcommunityId) {
      const { rows: [mem] } = await client.query(
        'SELECT mf_community.is_article_org_space_member($1::uuid, $2::uuid, $3::uuid) AS ok',
        [v.organizationId, v.subcommunityId, actorId],
      );
      if (!mem?.ok) throw new ArticleValidationError(403, 'FORBIDDEN');
    }

    let savedSeries;
    let statusCode = 201;

    if (seriesId) {
      const { rows: [existing] } = await client.query(
        'SELECT * FROM mf_community.article_series WHERE id = $1 FOR UPDATE',
        [seriesId],
      );
      if (!existing) throw new ArticleValidationError(404, 'SERIES_NOT_FOUND');
      if (existing.author_id !== actorId) throw new ArticleValidationError(403, 'FORBIDDEN');

      const { rows: [updated] } = await client.query(
        `UPDATE mf_community.article_series
         SET slug = $2,
             title = $3,
             description = $4,
             organization_id = $5,
             subcommunity_id = $6,
             updated_at = pg_catalog.clock_timestamp()
         WHERE id = $1 AND author_id = $7
         RETURNING *`,
        [seriesId, v.slug, v.title, v.description, v.organizationId, v.subcommunityId, actorId],
      );
      savedSeries = updated;
      statusCode = 200;
    } else {
      const { rows: [inserted] } = await client.query(
        `INSERT INTO mf_community.article_series (author_id, slug, title, description, organization_id, subcommunity_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [actorId, v.slug, v.title, v.description, v.organizationId, v.subcommunityId],
      );
      savedSeries = inserted;
    }

    if (v.orderedArticleIds) {
      if (v.orderedArticleIds.length > 0) {
        const { rows: ownedRows } = await client.query(
          'SELECT id, author_id FROM mf_community.article WHERE id = ANY($1::uuid[])',
          [v.orderedArticleIds],
        );
        const ownedMap = new Map(ownedRows.map(r => [r.id, r.author_id]));
        for (const aid of v.orderedArticleIds) {
          if (!ownedMap.has(aid)) throw new ArticleValidationError(404, 'ARTICLE_NOT_FOUND');
          if (ownedMap.get(aid) !== actorId) throw new ArticleValidationError(403, 'FORBIDDEN');
        }
      }

      // Clear articles previously in this series that are no longer in orderedArticleIds
      await client.query(
        `UPDATE mf_community.article
         SET series_id = NULL, series_position = NULL, updated_at = pg_catalog.clock_timestamp()
         WHERE series_id = $1 AND author_id = $2 AND NOT (id = ANY($3::uuid[]))`,
        [savedSeries.id, actorId, v.orderedArticleIds],
      );

      for (let i = 0; i < v.orderedArticleIds.length; i += 1) {
        await client.query(
          `UPDATE mf_community.article
           SET series_id = $2, series_position = $3, updated_at = pg_catalog.clock_timestamp()
           WHERE id = $1 AND author_id = $4`,
          [v.orderedArticleIds[i], savedSeries.id, i + 1, actorId],
        );
      }
    }

    const { rows: seriesArticleRows } = await client.query(
      `SELECT *
       FROM mf_community.article
       WHERE series_id = $1
       ORDER BY series_position ASC NULLS LAST, published_at ASC NULLS LAST, created_at ASC, id ASC`,
      [savedSeries.id],
    );
    const articles = await hydrateArticles(client, seriesArticleRows, { actorId, includeBody: false });
    const profMap = await loadProfilesMap(client, [savedSeries.author_id]);
    const prof = profMap.get(savedSeries.author_id);

    return [statusCode, {
      series: {
        id: savedSeries.id,
        authorId: savedSeries.author_id,
        authorHandle: prof?.handle ?? null,
        authorStageName: prof?.stage_name ?? null,
        slug: savedSeries.slug,
        title: savedSeries.title,
        description: savedSeries.description ?? '',
        organizationId: savedSeries.organization_id ?? null,
        subcommunityId: savedSeries.subcommunity_id ?? null,
        createdAt: savedSeries.created_at,
        updatedAt: savedSeries.updated_at ?? savedSeries.created_at,
      },
      articles,
    }];
  }

  // ── 9. Co-authors (Invite / Respond / Remove) ───────────────────────────────
  if (route === 'coauthors/invite' && method === 'POST') {
    if (!actorId) throw new ArticleValidationError(401, 'UNAUTHORIZED');
    const articleId = asUuid(body.articleId, 'article_id');
    const { rows: [article] } = await client.query(
      'SELECT id, author_id, organization_id, subcommunity_id FROM mf_community.article WHERE id = $1',
      [articleId],
    );
    if (!article) throw new ArticleValidationError(404, 'ARTICLE_NOT_FOUND');
    if (article.author_id !== actorId) throw new ArticleValidationError(403, 'FORBIDDEN');

    const targets = await resolveCoauthorTargets(client, {
      coauthorIds: body.coauthorId ? [body.coauthorId] : undefined,
      coauthorHandles: body.coauthorHandle ? [body.coauthorHandle] : undefined,
    });
    if (targets.length === 0) {
      throw new ArticleValidationError(400, 'COAUTHOR_REQUIRED');
    }
    const coauthorId = targets[0];
    if (coauthorId === actorId) {
      throw new ArticleValidationError(400, 'SELF_COAUTHOR_DENIED');
    }

    await assertCoauthorOrgSpaceMembership(client, {
      organizationId: article.organization_id,
      subcommunityId: article.subcommunity_id,
      coauthorId,
    });

    const { rows: [existing] } = await client.query(
      'SELECT status, created_at FROM mf_community.article_coauthor WHERE article_id = $1 AND coauthor_id = $2',
      [articleId, coauthorId],
    );
    if (existing) {
      if (existing.status === 'DECLINED') {
        await client.query(
          'DELETE FROM mf_community.article_coauthor WHERE article_id = $1 AND coauthor_id = $2',
          [articleId, coauthorId],
        );
      } else {
        throw new ArticleValidationError(409, 'COAUTHOR_ALREADY_INVITED');
      }
    }

    const { rows: [invited] } = await client.query(
      `INSERT INTO mf_community.article_coauthor (article_id, coauthor_id, status)
       VALUES ($1, $2, 'INVITED')
       RETURNING article_id, coauthor_id, status, created_at`,
      [articleId, coauthorId],
    );
    const profMap = await loadProfilesMap(client, [coauthorId]);
    const prof = profMap.get(coauthorId);

    return [201, {
      coauthor: {
        articleId: invited.article_id,
        coauthorId: invited.coauthor_id,
        handle: prof?.handle ?? null,
        stageName: prof?.stage_name ?? null,
        status: invited.status,
        createdAt: invited.created_at,
      },
    }];
  }

  if (route === 'coauthors/respond' && method === 'POST') {
    if (!actorId) throw new ArticleValidationError(401, 'UNAUTHORIZED');
    const articleId = asUuid(body.articleId, 'article_id');
    const decision = String(body.decision ?? body.status ?? '').trim().toUpperCase();
    if (!VALID_COAUTHOR_DECISIONS.has(decision)) {
      throw new ArticleValidationError(400, 'INVALID_COAUTHOR_DECISION');
    }

    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.article_coauthor
       SET status = $3
       WHERE article_id = $1 AND coauthor_id = $2
       RETURNING article_id, coauthor_id, status, created_at`,
      [articleId, actorId, decision],
    );
    if (!updated) throw new ArticleValidationError(404, 'COAUTHOR_INVITE_NOT_FOUND');

    const profMap = await loadProfilesMap(client, [actorId]);
    const prof = profMap.get(actorId);
    return [200, {
      coauthor: {
        articleId: updated.article_id,
        coauthorId: updated.coauthor_id,
        handle: prof?.handle ?? null,
        stageName: prof?.stage_name ?? null,
        status: updated.status,
        createdAt: updated.created_at,
      },
    }];
  }

  if (route === 'coauthors/remove' && method === 'POST') {
    if (!actorId) throw new ArticleValidationError(401, 'UNAUTHORIZED');
    const articleId = asUuid(body.articleId, 'article_id');
    const { rows: [article] } = await client.query(
      'SELECT id, author_id FROM mf_community.article WHERE id = $1',
      [articleId],
    );
    if (!article) throw new ArticleValidationError(404, 'ARTICLE_NOT_FOUND');

    const targets = await resolveCoauthorTargets(client, {
      coauthorIds: body.coauthorId ? [body.coauthorId] : undefined,
      coauthorHandles: body.coauthorHandle ? [body.coauthorHandle] : undefined,
    });
    const coauthorId = targets[0] ?? actorId;
    if (article.author_id !== actorId && coauthorId !== actorId) {
      throw new ArticleValidationError(403, 'FORBIDDEN');
    }

    const { rowCount } = await client.query(
      'DELETE FROM mf_community.article_coauthor WHERE article_id = $1 AND coauthor_id = $2',
      [articleId, coauthorId],
    );
    if (rowCount === 0) throw new ArticleValidationError(404, 'COAUTHOR_NOT_FOUND');
    return [200, { removed: true, articleId, coauthorId }];
  }

  // ── 10. Context Notes ───────────────────────────────────────────────────────
  if (route === 'context-notes' && method === 'GET') {
    const articleRow = await resolveArticleForDetail(client, {
      id: params.get('articleId'),
      slug: params.get('slug'),
      authorHandle: params.get('authorHandle') ?? params.get('author'),
    });
    if (!articleRow) throw new ArticleValidationError(404, 'ARTICLE_NOT_FOUND');

    const { rows: noteRows } = await client.query(
      `SELECT id, article_id, author_id, note_kind, note_text, status, moderated_by, moderated_at, created_at, updated_at
       FROM mf_community.article_context_note
       WHERE article_id = $1
       ORDER BY CASE status WHEN 'PUBLISHED' THEN 0 WHEN 'PROPOSED' THEN 1 ELSE 2 END, created_at ASC`,
      [articleRow.id],
    );
    const profMap = await loadProfilesMap(client, noteRows.map(n => n.author_id));
    return [200, {
      articleId: articleRow.id,
      contextNotes: noteRows.map(n => {
        const prof = profMap.get(n.author_id);
        return {
          id: n.id,
          articleId: n.article_id,
          authorId: n.author_id,
          authorHandle: prof?.handle ?? null,
          authorStageName: prof?.stage_name ?? null,
          noteKind: n.note_kind ?? 'CONTEXT',
          noteText: n.note_text,
          status: n.status,
          moderatedBy: n.moderated_by ?? null,
          moderatedAt: n.moderated_at ?? null,
          createdAt: n.created_at,
          updatedAt: n.updated_at ?? n.created_at,
        };
      }),
    }];
  }

  if (route === 'context-notes/create' && method === 'POST') {
    if (!actorId) throw new ArticleValidationError(401, 'UNAUTHORIZED');
    const v = validateContextNoteInput(body);
    const articleRow = await resolveArticleForDetail(client, {
      id: body.articleId,
      slug: body.slug,
      authorHandle: body.authorHandle,
    });
    if (!articleRow) throw new ArticleValidationError(404, 'ARTICLE_NOT_FOUND');

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.article_context_note (article_id, author_id, note_kind, note_text, status)
       VALUES ($1, $2, $3, $4, 'PROPOSED')
       RETURNING id, article_id, author_id, note_kind, note_text, status, moderated_by, moderated_at, created_at, updated_at`,
      [articleRow.id, actorId, v.noteKind, v.noteText],
    );
    const profMap = await loadProfilesMap(client, [actorId]);
    const prof = profMap.get(actorId);
    return [201, {
      contextNote: {
        id: created.id,
        articleId: created.article_id,
        authorId: created.author_id,
        authorHandle: prof?.handle ?? null,
        authorStageName: prof?.stage_name ?? null,
        noteKind: created.note_kind ?? 'CONTEXT',
        noteText: created.note_text,
        status: created.status,
        moderatedBy: created.moderated_by ?? null,
        moderatedAt: created.moderated_at ?? null,
        createdAt: created.created_at,
        updatedAt: created.updated_at ?? created.created_at,
      },
    }];
  }

  if (route === 'context-notes/moderate' && method === 'POST') {
    if (!actorId) throw new ArticleValidationError(401, 'UNAUTHORIZED');
    const noteId = asUuid(body.noteId ?? body.id, 'note_id');
    const nextStatus = String(body.decision ?? body.status ?? '').trim().toUpperCase();
    if (!VALID_CONTEXT_NOTE_STATUSES.has(nextStatus)) {
      throw new ArticleValidationError(400, 'INVALID_NOTE_STATUS');
    }

    const { rows: [noteAndArticle] } = await client.query(
      `SELECT cn.id, cn.article_id, a.author_id AS article_author_id
       FROM mf_community.article_context_note cn
       JOIN mf_community.article a ON a.id = cn.article_id
       WHERE cn.id = $1`,
      [noteId],
    );
    if (!noteAndArticle) throw new ArticleValidationError(404, 'CONTEXT_NOTE_NOT_FOUND');
    if (noteAndArticle.article_author_id !== actorId) {
      throw new ArticleValidationError(403, 'FORBIDDEN');
    }

    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.article_context_note
       SET status = $2
       WHERE id = $1
       RETURNING id, article_id, author_id, note_kind, note_text, status, moderated_by, moderated_at, created_at, updated_at`,
      [noteId, nextStatus],
    );
    const profMap = await loadProfilesMap(client, [updated.author_id]);
    const prof = profMap.get(updated.author_id);

    return [200, {
      contextNote: {
        id: updated.id,
        articleId: updated.article_id,
        authorId: updated.author_id,
        authorHandle: prof?.handle ?? null,
        authorStageName: prof?.stage_name ?? null,
        noteKind: updated.note_kind ?? 'CONTEXT',
        noteText: updated.note_text,
        status: updated.status,
        moderatedBy: updated.moderated_by ?? null,
        moderatedAt: updated.moderated_at ?? null,
        createdAt: updated.created_at,
        updatedAt: updated.updated_at ?? updated.created_at,
      },
    }];
  }

  // ── 11. Organizations, Spaces & Active Members (Zero-UUID Pickers) ──────────
  if (route === 'orgs' && method === 'GET') {
    if (!actorId) throw new ArticleValidationError(401, 'UNAUTHORIZED');

    const { rows: orgRows } = await client.query(
      `SELECT DISTINCT op.id, op.owner_id, op.display_name, op.org_type,
              CASE WHEN op.owner_id = $1 THEN 'OWNER' ELSE 'MEMBER' END AS role
       FROM mf_orgs.org_profile op
       LEFT JOIN mf_orgs.org_member om
         ON om.org_id = op.id AND om.account_id = $1 AND om.status = 'ACTIVE'
       WHERE op.owner_id = $1 OR om.account_id = $1
       ORDER BY op.display_name ASC`,
      [actorId],
    );

    const { rows: spaceRows } = await client.query(
      `SELECT DISTINCT sc.id, sc.owner_id, sc.slug, sc.display_name,
              CASE WHEN sc.owner_id = $1 THEN 'OWNER' ELSE 'MEMBER' END AS role
       FROM mf_community.subcommunity sc
       LEFT JOIN mf_community.subcommunity_member sm
         ON sm.subcommunity_id = sc.id AND sm.account_id = $1 AND sm.status = 'ACTIVE'
       WHERE sc.owner_id = $1 OR sm.account_id = $1
       ORDER BY sc.display_name ASC`,
      [actorId],
    );

    const orgIds = orgRows.map(o => o.id);
    const spaceIds = spaceRows.map(s => s.id);

    const orgMemberships = new Map();
    const spaceMemberships = new Map();
    const addOrgMember = (acctId, orgId) => {
      if (!acctId || !orgId) return;
      const set = orgMemberships.get(acctId) ?? new Set();
      set.add(orgId);
      orgMemberships.set(acctId, set);
    };
    const addSpaceMember = (acctId, spaceId) => {
      if (!acctId || !spaceId) return;
      const set = spaceMemberships.get(acctId) ?? new Set();
      set.add(spaceId);
      spaceMemberships.set(acctId, set);
    };

    for (const o of orgRows) addOrgMember(o.owner_id, o.id);
    for (const s of spaceRows) addSpaceMember(s.owner_id, s.id);

    if (orgIds.length > 0) {
      const { rows: omRows } = await client.query(
        `SELECT org_id, account_id
         FROM mf_orgs.org_member
         WHERE org_id = ANY($1::uuid[]) AND status = 'ACTIVE'`,
        [orgIds],
      );
      for (const m of omRows) addOrgMember(m.account_id, m.org_id);
    }

    if (spaceIds.length > 0) {
      const { rows: smRows } = await client.query(
        `SELECT subcommunity_id, account_id
         FROM mf_community.subcommunity_member
         WHERE subcommunity_id = ANY($1::uuid[]) AND status = 'ACTIVE'`,
        [spaceIds],
      );
      for (const m of smRows) addSpaceMember(m.account_id, m.subcommunity_id);
    }

    const { rows: searchProfiles } = await client.query(
      `SELECT account_id, handle, stage_name
       FROM mf_profile.public_search_profiles
       WHERE account_id <> $1
       ORDER BY handle ASC
       LIMIT 100`,
      [actorId],
    );

    const members = searchProfiles.map(p => ({
      accountId: p.account_id,
      handle: p.handle,
      stageName: p.stage_name,
      organizationIds: [...(orgMemberships.get(p.account_id) ?? [])],
      subcommunityIds: [...(spaceMemberships.get(p.account_id) ?? [])],
    }));

    return [200, {
      organizations: orgRows.map(o => ({
        id: o.id,
        displayName: o.display_name,
        orgType: o.org_type,
        role: o.role,
      })),
      spaces: spaceRows.map(s => ({
        id: s.id,
        slug: s.slug,
        displayName: s.display_name,
        role: s.role,
      })),
      members,
    }];
  }

  throw new ArticleValidationError(404, 'NOT_FOUND');
}
