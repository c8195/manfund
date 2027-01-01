import { createHash } from 'node:crypto';
import { stripBidiChars } from '../platform/markdown-safe.mjs';
import { evaluateCustomFilters } from '../platform/moderation-filters.mjs';
import { renderOgCardPng } from '../platform/og-card.mjs';
import { encodeQrSvg } from '../platform/qr-code.mjs';
import { inspectDiscoverySafeLink } from '../platform/safelink.mjs';
import { parseSearchOperators, SearchQueryError } from '../platform/search-operators.mjs';
import { resolvePublicWebOrigin } from './articles.mjs';
import {
  asOptionalUuid,
  asUuid,
  buildAndroidAssetLinks,
  buildAppleAppSiteAssociation,
  buildAtprotoDid,
  buildOembedPayload,
  decodeDiscoveryKeysetCursor,
  DiscoveryValidationError,
  encodeDiscoveryKeysetCursor,
  isUuid,
  M6_DISCOVERY_ROUTES,
  parseOembedTargetUrl,
  parseStrictPositiveInt,
  scoreFeedItems,
  VALID_SEARCH_TYPES,
  validateAccountLabelInput,
  validateCollectionInput,
  validateCollectionItemsMutation,
  validateFeedConfigInput,
  validateSafeLinkRuleInput,
  validateShortLinkInput,
  validateStarterPackInput,
} from './discovery.mjs';

const digest = value => createHash('sha256').update(value).digest();

const OPTIONAL_AUTH_ROUTES = new Set([
  'starter-packs',
  'starter-packs/detail',
  'starter-packs/qr',
  'collections',
  'collections/detail',
  'feeds/configs',
  'feeds/run',
  'search',
  'trends',
  'safelink/check',
  'links/resolve',
  'og-card',
]);

const PUBLIC_NO_SESSION_ROUTES = new Set([
  'oembed',
  '.well-known/apple-app-site-association',
  '.well-known/assetlinks.json',
  '.well-known/atproto-did',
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

function escapeLike(str) {
  return String(str).replace(/[\\%_]/g, ch => `\\${ch}`);
}

function mapPgError(err) {
  if (err instanceof DiscoveryValidationError) {
    return [err.status, { error: err.code, ...(err.extra || {}) }];
  }
  if (err instanceof SearchQueryError) {
    return [err.status, { error: err.code }];
  }
  const rawMsg = String(err?.message || '').split('\n')[0].trim();
  const code = err?.code || '';

  if (rawMsg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (rawMsg.includes('PRIVILEGED_CAPABILITY_REQUIRED')) return [403, { error: 'PRIVILEGED_CAPABILITY_REQUIRED' }];
  if (rawMsg.includes('MFA_STEP_UP_REQUIRED')) return [403, { error: 'MFA_STEP_UP_REQUIRED' }];
  if (rawMsg.includes('BLOCKED_USER')) return [403, { error: 'BLOCKED_USER' }];
  if (rawMsg === 'NOT_FOUND' || rawMsg.endsWith('_NOT_FOUND')) {
    return [404, { error: rawMsg }];
  }
  if (code === '42501' || rawMsg.includes('FORBIDDEN')) {
    const safe = /^[A-Z0-9_]{3,64}$/.test(rawMsg) ? rawMsg : 'FORBIDDEN';
    return [403, { error: safe }];
  }
  if (code === '23505') {
    const constraint = String(err?.constraint || '');
    if (constraint.includes('slug')) return [409, { error: 'SLUG_CONFLICT' }];
    return [409, { error: 'CONFLICT' }];
  }
  if (code === '23503') return [400, { error: 'REFERENCE_NOT_FOUND' }];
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
  return [500, { error: 'DISCOVERY_ERROR' }];
}

async function isGovernanceOperator(client, actorId) {
  const { rows: [row] } = await client.query('SELECT mf_identity.is_governance_operator($1) AS ok', [actorId]);
  return Boolean(row?.ok);
}

async function hasFreshMfa(client, bearer) {
  const { rows: [row] } = await client.query(
    `SELECT EXISTS (
       SELECT 1
       FROM mf_identity.session s
       JOIN mf_identity.mfa_assertion m
         ON m.session_id = s.id AND m.account_id = s.account_id
        AND m.issuer = s.issuer AND m.subject = s.subject AND m.audience = s.audience
       WHERE s.token_sha256 = $1
         AND m.revoked_at IS NULL
         AND m.verified_at BETWEEN pg_catalog.clock_timestamp() - interval '5 minutes' AND pg_catalog.clock_timestamp()
         AND m.expires_at > pg_catalog.clock_timestamp()
         AND m.amr && ARRAY['totp', 'otp', 'mfa']
     ) AS ok`,
    [bearer],
  );
  return Boolean(row?.ok);
}

async function requireGovernanceMfa(client, actorId, bearerHash) {
  if (!actorId || !bearerHash) {
    throw new DiscoveryValidationError(401, 'UNAUTHORIZED');
  }
  if (!(await isGovernanceOperator(client, actorId))) {
    throw new DiscoveryValidationError(403, 'PRIVILEGED_CAPABILITY_REQUIRED');
  }
  if (!(await hasFreshMfa(client, bearerHash))) {
    throw new DiscoveryValidationError(403, 'MFA_STEP_UP_REQUIRED');
  }
}

async function loadProfilesMap(client, accountIds) {
  const uniqueIds = [...new Set(accountIds.filter(Boolean))];
  const map = new Map();
  if (uniqueIds.length === 0) return map;
  const { rows } = await client.query(
    `SELECT account_id, handle, stage_name, bio, craft_id, department, craft_label
     FROM mf_profile.public_search_profiles
     WHERE account_id = ANY($1::uuid[])`,
    [uniqueIds],
  );
  for (const r of rows) {
    map.set(r.account_id, r);
  }
  return map;
}

async function loadActiveCustomFilters(client, actorId) {
  if (!actorId) return [];
  const { rows } = await client.query(
    `SELECT cf.id,
            cf.title,
            cf.phrase,
            cf.action,
            cf.contexts,
            cf.expires_at,
            coalesce(
              (SELECT jsonb_agg(jsonb_build_object('keyword', k.keyword, 'wholeWord', k.whole_word) ORDER BY k.created_at ASC)
               FROM mf_governance.custom_filter_keyword k
               WHERE k.filter_id = cf.id),
              '[]'::jsonb
            ) AS keywords,
            coalesce(
              (SELECT array_agg(s.post_id ORDER BY s.created_at ASC)
               FROM mf_governance.custom_filter_status s
               WHERE s.filter_id = cf.id),
              ARRAY[]::uuid[]
            ) AS status_ids
     FROM mf_governance.custom_filter cf
     WHERE cf.account_id = $1
       AND (cf.expires_at IS NULL OR cf.expires_at > pg_catalog.clock_timestamp())`,
    [actorId],
  );
  return rows.map(r => ({
    id: r.id,
    title: r.title || r.phrase,
    phrase: r.phrase,
    action: r.action,
    contexts: Array.isArray(r.contexts) ? r.contexts : ['feed'],
    expiresAt: r.expires_at,
    keywords: Array.isArray(r.keywords) ? r.keywords : [],
    statusIds: Array.isArray(r.status_ids) ? r.status_ids : [],
  }));
}

async function isAvatarHiddenForOg(client, accountId, viewerId) {
  if (!accountId) return true;
  const { rows: [row] } = await client.query(
    'SELECT mf_governance.is_avatar_hidden_for_og($1::uuid, $2::uuid) AS hidden',
    [accountId, viewerId ?? null],
  );
  return Boolean(row?.hidden);
}

function parseTsIdCursor(rawCursor) {
  if (!rawCursor) return { cursorTs: null, cursorId: null };
  const parts = String(rawCursor).split('|');
  const rawTs = String(parts[0] || '').trim();
  const ms = Date.parse(rawTs);
  if (!rawTs || !Number.isFinite(ms)) {
    throw new DiscoveryValidationError(400, 'INVALID_CURSOR');
  }
  const cursorTs = /^\d{4}-\d{2}-\d{2}T/.test(rawTs) ? rawTs : new Date(ms).toISOString();
  const cursorId = parts[1] ? asUuid(parts[1], 'cursor') : null;
  return { cursorTs, cursorId };
}

function formatFeedConfigRow(row, creatorProfile = null) {
  return {
    id: row.id,
    accountId: row.account_id,
    creatorHandle: creatorProfile?.handle ?? null,
    creatorStageName: creatorProfile?.stage_name ?? null,
    name: row.name,
    slug: row.slug ?? null,
    description: row.description ?? '',
    targetingBucket: row.targeting_bucket ?? 'all',
    chronologicalOnly: Boolean(row.chronological_only),
    isPublic: Boolean(row.is_public),
    isDefault: Boolean(row.is_default),
    lookbackHours: Number(row.lookback_hours ?? 240),
    recencyWeight: Number(row.recency_weight ?? 1),
    tagWeight: Number(row.tag_weight ?? 1),
    followWeight: Number(row.follow_weight ?? 1.5),
    ftsWeight: Number(row.fts_weight ?? 2),
    diversityWeight: Number(row.diversity_weight ?? 0.5),
    includeTags: Array.isArray(row.include_tags) ? row.include_tags : [],
    excludeTags: Array.isArray(row.exclude_tags) ? row.exclude_tags : [],
    languages: Array.isArray(row.languages) ? row.languages : [],
    semanticSearchEnabled: false,
    archived: Boolean(row.archived),
    createdAt: row.created_at ?? row.updated_at,
    updatedAt: row.updated_at ?? row.created_at,
  };
}

function formatStarterPackSummary(row, creatorProfile = null) {
  return {
    id: row.id,
    creatorId: row.creator_id,
    creatorHandle: creatorProfile?.handle ?? null,
    creatorStageName: creatorProfile?.stage_name ?? null,
    slug: row.slug,
    title: row.title,
    description: row.description ?? '',
    memberAccountIds: Array.isArray(row.member_account_ids) ? row.member_account_ids : [],
    memberCount: Array.isArray(row.member_account_ids) ? row.member_account_ids.length : 0,
    feedIds: Array.isArray(row.feed_ids) ? row.feed_ids : [],
    bulkFollowCount: Number(row.bulk_follow_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
  };
}

function formatCollectionSummary(row, ownerProfile = null) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    ownerHandle: ownerProfile?.handle ?? null,
    ownerStageName: ownerProfile?.stage_name ?? null,
    slug: row.slug ?? null,
    title: row.title,
    description: row.description ?? '',
    visibility: row.visibility,
    itemKind: row.item_kind ?? 'mixed',
    itemIds: Array.isArray(row.item_ids) ? row.item_ids : [],
    itemCount: Array.isArray(row.items_json) && row.items_json.length > 0
      ? row.items_json.length
      : (Array.isArray(row.item_ids) ? row.item_ids.length : 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
  };
}

async function resolveCollectionItems(client, actorId, rawItems, defaultKind = 'mixed') {
  const entries = [];
  const itemIds = [];
  const seenItemIds = new Set();

  for (const raw of rawItems) {
    const type = raw.type || (defaultKind === 'mixed' ? 'post' : defaultKind);
    let resolvedId = raw.id ?? null;

    if (type === 'profile') {
      if (!resolvedId && raw.handle) {
        const { rows: [pRow] } = await client.query(
          'SELECT account_id FROM mf_profile.public_search_profiles WHERE lower(handle) = $1 LIMIT 1',
          [raw.handle],
        );
        if (!pRow) throw new DiscoveryValidationError(404, 'COLLECTION_ITEM_NOT_FOUND', { type, handle: raw.handle });
        resolvedId = pRow.account_id;
      } else if (resolvedId) {
        const { rows: [pRow] } = await client.query(
          'SELECT account_id FROM mf_profile.public_search_profiles WHERE account_id = $1',
          [resolvedId],
        );
        if (!pRow) throw new DiscoveryValidationError(404, 'COLLECTION_ITEM_NOT_FOUND', { type, id: resolvedId });
      }
    } else if (type === 'article') {
      if (!resolvedId && raw.slug) {
        const { rows: [aRow] } = await client.query(
          'SELECT id FROM mf_community.get_unlisted_article_by_slug($1, $2) LIMIT 1',
          [raw.slug, raw.handle ?? null],
        );
        if (!aRow) throw new DiscoveryValidationError(404, 'COLLECTION_ITEM_NOT_FOUND', { type, slug: raw.slug });
        resolvedId = aRow.id;
      } else if (resolvedId) {
        const { rows: [aRow] } = await client.query(
          `SELECT id FROM mf_community.article
           WHERE id = $1
             AND (
               status IN ('PUBLISHED', 'UNLISTED')
               OR author_id = $2
               OR mf_community.is_accepted_coauthor(id, $2)
             )`,
          [resolvedId, actorId],
        );
        if (!aRow) throw new DiscoveryValidationError(404, 'COLLECTION_ITEM_NOT_FOUND', { type, id: resolvedId });
      }
    } else if (type === 'post') {
      if (!resolvedId) throw new DiscoveryValidationError(400, 'INVALID_COLLECTION_ITEM');
      const { rows: [fpRow] } = await client.query(
        'SELECT id FROM mf_community.feed_post WHERE id = $1 AND mf_community.is_feed_post_visible(id, $2)',
        [resolvedId, actorId],
      );
      if (!fpRow) throw new DiscoveryValidationError(404, 'COLLECTION_ITEM_NOT_FOUND', { type, id: resolvedId });
    } else if (type === 'opportunity') {
      if (!resolvedId) throw new DiscoveryValidationError(400, 'INVALID_COLLECTION_ITEM');
      const { rows: [oppRow] } = await client.query(
        'SELECT id FROM mf_opportunities.public_search_opportunities WHERE id = $1',
        [resolvedId],
      );
      if (!oppRow) throw new DiscoveryValidationError(404, 'COLLECTION_ITEM_NOT_FOUND', { type, id: resolvedId });
    }

    if (!resolvedId) throw new DiscoveryValidationError(400, 'INVALID_COLLECTION_ITEM');
    if (!seenItemIds.has(resolvedId)) {
      seenItemIds.add(resolvedId);
      itemIds.push(resolvedId);
    }
    entries.push({
      type,
      id: resolvedId,
      note: raw.note ?? '',
    });
  }

  if (entries.length > 100 || itemIds.length > 100) {
    throw new DiscoveryValidationError(400, 'TOO_MANY_COLLECTION_ITEMS');
  }

  return { itemsJson: entries, itemIds };
}

async function hydrateCollectionItemsForViewer(client, collectionRow, actorId) {
  const rawEntries = Array.isArray(collectionRow.items_json) && collectionRow.items_json.length > 0
    ? collectionRow.items_json
    : (Array.isArray(collectionRow.item_ids)
        ? collectionRow.item_ids.map(id => ({
            type: collectionRow.item_kind && collectionRow.item_kind !== 'mixed' ? collectionRow.item_kind : 'post',
            id,
            note: '',
          }))
        : []);

  if (rawEntries.length === 0) return [];

  const postIds = [];
  const articleIds = [];
  const oppIds = [];
  const profileIds = [];

  for (const entry of rawEntries) {
    if (!entry || !entry.id) continue;
    if (entry.type === 'post') postIds.push(entry.id);
    else if (entry.type === 'article') articleIds.push(entry.id);
    else if (entry.type === 'opportunity') oppIds.push(entry.id);
    else if (entry.type === 'profile') profileIds.push(entry.id);
  }

  const customFilters = await loadActiveCustomFilters(client, actorId);

  const postMap = new Map();
  if (postIds.length > 0) {
    const { rows: pRows } = await client.query(
      `SELECT fp.id, fp.author_id, fp.post_kind, fp.title, fp.body, fp.visibility,
              fp.content_warning, fp.tags, fp.hashtags, fp.created_at
       FROM mf_community.feed_post fp
       WHERE fp.id = ANY($1::uuid[])
         AND fp.deleted_at IS NULL
         AND fp.moderation_state = 'VISIBLE'
         AND EXISTS (SELECT 1 FROM mf_profile.public_search_profiles psp WHERE psp.account_id = fp.author_id)
         AND mf_community.is_feed_post_visible(fp.id, $2)
         AND ($2::uuid IS NULL OR NOT EXISTS (
           SELECT 1 FROM mf_governance.thread_mute tm
           WHERE tm.account_id = $2::uuid
             AND tm.root_post_id = coalesce(fp.root_post_id, fp.id)
         ))`,
      [postIds, actorId],
    );
    const pAuthors = await loadProfilesMap(client, pRows.map(r => r.author_id));
    for (const r of pRows) {
      const hay = `${r.title ?? ''}\n${r.body ?? ''}\n${r.content_warning ?? ''}`;
      const fm = customFilters.length > 0 ? evaluateCustomFilters(hay, customFilters, 'feed', Date.now(), { statusId: r.id }) : { action: 'none', matched: [] };
      if (fm.action === 'hide') continue;
      const prof = pAuthors.get(r.author_id);
      postMap.set(r.id, {
        id: r.id,
        authorId: r.author_id,
        authorHandle: prof?.handle ?? null,
        authorStageName: prof?.stage_name ?? null,
        postKind: r.post_kind,
        title: r.title ?? '',
        body: r.body,
        visibility: r.visibility,
        tags: Array.isArray(r.tags) ? r.tags : [],
        createdAt: r.created_at,
        ...(fm.action === 'warn' || fm.action === 'blur' ? { filterMatch: fm } : {}),
      });
    }
  }

  const articleMap = new Map();
  if (articleIds.length > 0) {
    const { rows: aRows } = await client.query(
      `SELECT a.id, a.author_id, a.slug, a.title, a.summary, a.tags, a.status,
              a.reading_time_minutes, a.published_at, a.created_at
       FROM mf_community.article a
       WHERE a.id = ANY($1::uuid[])
         AND (
           a.status IN ('PUBLISHED', 'UNLISTED')
           OR a.author_id = $2
           OR mf_community.is_accepted_coauthor(a.id, $2)
         )
         AND (
           a.author_id = $2
           OR EXISTS (SELECT 1 FROM mf_profile.public_search_profiles psp WHERE psp.account_id = a.author_id)
         )
         AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(a.author_id, $2))`,
      [articleIds, actorId],
    );
    const aAuthors = await loadProfilesMap(client, aRows.map(r => r.author_id));
    for (const r of aRows) {
      const hay = `${r.title ?? ''}\n${r.summary ?? ''}`;
      const fm = customFilters.length > 0 ? evaluateCustomFilters(hay, customFilters, 'feed', Date.now(), { statusId: r.id }) : { action: 'none', matched: [] };
      if (fm.action === 'hide') continue;
      const prof = aAuthors.get(r.author_id);
      articleMap.set(r.id, {
        id: r.id,
        authorId: r.author_id,
        authorHandle: prof?.handle ?? null,
        authorStageName: prof?.stage_name ?? null,
        slug: r.slug,
        title: r.title,
        summary: r.summary ?? '',
        tags: Array.isArray(r.tags) ? r.tags : [],
        status: r.status,
        readingTimeMinutes: Number(r.reading_time_minutes ?? 1),
        publishedAt: r.published_at ?? r.created_at,
        ...(fm.action === 'warn' || fm.action === 'blur' ? { filterMatch: fm } : {}),
      });
    }
  }

  const oppMap = new Map();
  if (oppIds.length > 0) {
    const { rows: oRows } = await client.query(
      `SELECT id, project_id, project_title, department, craft_id, craft_label, title, region, language, pay_status, published_at
       FROM mf_opportunities.public_search_opportunities
       WHERE id = ANY($1::uuid[])`,
      [oppIds],
    );
    for (const r of oRows) {
      oppMap.set(r.id, {
        id: r.id,
        projectId: r.project_id,
        projectTitle: r.project_title,
        department: r.department,
        craftId: r.craft_id,
        craftLabel: r.craft_label,
        title: r.title,
        region: r.region,
        language: r.language,
        payStatus: r.pay_status,
        publishedAt: r.published_at,
      });
    }
  }

  const profileMap = new Map();
  if (profileIds.length > 0) {
    const { rows: prRows } = await client.query(
      `SELECT account_id, handle, stage_name, bio, craft_id, department, craft_label, region
       FROM mf_profile.public_search_profiles
       WHERE account_id = ANY($1::uuid[])
         AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(account_id, $2))`,
      [profileIds, actorId],
    );
    for (const r of prRows) {
      profileMap.set(r.account_id, {
        accountId: r.account_id,
        handle: r.handle,
        stageName: r.stage_name,
        bio: r.bio ?? '',
        craftId: r.craft_id,
        department: r.department,
        craftLabel: r.craft_label,
        region: r.region ?? null,
      });
    }
  }

  const hydrated = [];
  for (const entry of rawEntries) {
    if (!entry || !entry.id) continue;
    let payload = null;
    if (entry.type === 'post') payload = postMap.get(entry.id) ?? null;
    else if (entry.type === 'article') payload = articleMap.get(entry.id) ?? null;
    else if (entry.type === 'opportunity') payload = oppMap.get(entry.id) ?? null;
    else if (entry.type === 'profile') payload = profileMap.get(entry.id) ?? null;
    if (!payload) continue;
    hydrated.push({
      type: entry.type,
      id: entry.id,
      note: entry.note ?? '',
      item: payload,
    });
  }
  return hydrated;
}

export async function postgresDiscovery(
  pool,
  { route, method, body = {}, token, params = new URLSearchParams() } = {},
) {
  if (!M6_DISCOVERY_ROUTES.has(route) || route === 'openapi.json') {
    return [404, { error: 'NOT_FOUND' }];
  }

  const normalizedMethod = (method || 'GET').toUpperCase();

  // Stateless .well-known endpoints (zero DB required)
  if (route === '.well-known/apple-app-site-association' && normalizedMethod === 'GET') {
    return [200, buildAppleAppSiteAssociation(), { 'content-type': 'application/json; charset=utf-8' }];
  }
  if (route === '.well-known/assetlinks.json' && normalizedMethod === 'GET') {
    return [200, buildAndroidAssetLinks(), { 'content-type': 'application/json; charset=utf-8' }];
  }
  if (route === '.well-known/atproto-did' && normalizedMethod === 'GET') {
    return [200, buildAtprotoDid(), { 'content-type': 'text/plain; charset=utf-8' }];
  }

  if (!pool) {
    return [503, { error: 'DISCOVERY_UNAVAILABLE' }];
  }

  const searchParams = normalizeSearchParams(params);
  const mineRequested = ['1', 'true'].includes(String(searchParams.get('mine') || '').toLowerCase());
  const isNoSession = PUBLIC_NO_SESSION_ROUTES.has(route);
  const isOptionalAuth = !isNoSession && OPTIONAL_AUTH_ROUTES.has(route) && !mineRequested;

  if (!isNoSession && !isOptionalAuth && !token) {
    return [401, { error: 'UNAUTHORIZED' }];
  }
  if (!isNoSession && token && !/^[A-Za-z0-9_-]+$/.test(token)) {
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
    let bearerHash = null;

    if (!isNoSession && token && /^[A-Za-z0-9_-]+$/.test(token)) {
      bearerHash = digest(token);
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
          bearerHash = null;
        }
      } else {
        await client.query("SELECT pg_catalog.set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
        const { rows: [actorRow] } = await client.query(
          'SELECT mf_engagements.require_active_actor($1) AS account_id',
          [bearerHash],
        );
        actorId = actorRow?.account_id ?? null;
        if (!actorId) throw new DiscoveryValidationError(401, 'UNAUTHORIZED');
      }
    }

    await client.query(
      "SELECT pg_catalog.set_config('manfund.account_id', $1, true)",
      [actorId ?? ''],
    );

    const result = await dispatchDiscoveryRoute(client, {
      actorId,
      bearerHash,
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

async function dispatchDiscoveryRoute(client, { actorId, bearerHash, route, method, body, params }) {
  const origin = resolvePublicWebOrigin();

  // ============================================================================
  // 1. Starter Packs
  // ============================================================================
  if (route === 'starter-packs' && method === 'GET') {
    const mine = ['1', 'true'].includes(String(params.get('mine') || '').toLowerCase());
    if (mine && !actorId) throw new DiscoveryValidationError(401, 'UNAUTHORIZED');

    const q = stripBidiChars(params.get('q') ?? '').trim();
    const rawCreator = params.get('creatorHandle') ?? params.get('creator');
    const creatorHandle = rawCreator ? stripBidiChars(rawCreator).trim().replace(/^@+/, '').toLowerCase() : null;
    const rawLimit = params.get('limit');
    const limit = rawLimit !== null ? parseStrictPositiveInt(rawLimit, 'INVALID_LIMIT') : 20;
    if (limit > 50) throw new DiscoveryValidationError(400, 'INVALID_LIMIT');
    const { cursorTs, cursorId } = parseTsIdCursor(params.get('cursor'));

    const conditions = [];
    const values = [];
    const push = (v) => { values.push(v); return `$${values.length}`; };

    if (mine) {
      conditions.push(`sp.creator_id = ${push(actorId)}`);
    } else {
      const pActor = push(actorId);
      conditions.push(`(${pActor}::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(sp.creator_id, ${pActor}))`);
    }
    if (creatorHandle) {
      conditions.push(`lower(psp.handle) = ${push(creatorHandle)}`);
    }
    if (q) {
      const pLike = push(`%${escapeLike(q)}%`);
      conditions.push(`(sp.title ILIKE ${pLike} ESCAPE '\\' OR sp.description ILIKE ${pLike} ESCAPE '\\' OR sp.slug ILIKE ${pLike} ESCAPE '\\')`);
    }
    if (cursorTs) {
      const pTs = push(cursorTs);
      if (cursorId) {
        const pId = push(cursorId);
        conditions.push(`(sp.created_at, sp.id) < (${pTs}::timestamptz, ${pId}::uuid)`);
      } else {
        conditions.push(`sp.created_at < ${pTs}::timestamptz`);
      }
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const pLimit = push(limit + 1);
    const creatorJoin = mine ? 'LEFT JOIN' : 'JOIN';
    const { rows } = await client.query(
      `SELECT sp.*,
              psp.handle AS creator_handle,
              psp.stage_name AS creator_stage_name,
              to_char(sp.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts
       FROM mf_community.starter_pack sp
       ${creatorJoin} mf_profile.public_search_profiles psp ON psp.account_id = sp.creator_id
       ${whereSql}
       ORDER BY sp.created_at DESC, sp.id DESC
       LIMIT ${pLimit}`,
      values,
    );

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const starterPacks = sliced.map(r => formatStarterPackSummary(r, {
      handle: r.creator_handle,
      stage_name: r.creator_stage_name,
    }));
    const nextCursor = hasMore && sliced.length > 0
      ? `${sliced[sliced.length - 1].cursor_ts}|${sliced[sliced.length - 1].id}`
      : null;

    return [200, { starterPacks, nextCursor }];
  }

  if (route === 'starter-packs/detail' && method === 'GET') {
    const rawId = params.get('id');
    const rawSlug = params.get('slug');
    if (!rawId && !rawSlug) throw new DiscoveryValidationError(400, 'STARTER_PACK_IDENTIFIER_REQUIRED');

    let packRow = null;
    if (rawId) {
      const id = asUuid(rawId, 'pack_id');
      const { rows: [r] } = await client.query(
        `SELECT sp.*
         FROM mf_community.starter_pack sp
         JOIN mf_profile.public_search_profiles psp ON psp.account_id = sp.creator_id
         WHERE sp.id = $1
           AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(sp.creator_id, $2))`,
        [id, actorId],
      );
      packRow = r ?? null;
    } else {
      const slug = stripBidiChars(rawSlug).trim().toLowerCase();
      if (!slug) throw new DiscoveryValidationError(400, 'INVALID_SLUG');
      const { rows: [r] } = await client.query(
        `SELECT sp.*
         FROM mf_community.starter_pack sp
         JOIN mf_profile.public_search_profiles psp ON psp.account_id = sp.creator_id
         WHERE sp.slug = $1
           AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(sp.creator_id, $2))`,
        [slug, actorId],
      );
      packRow = r ?? null;
    }
    if (!packRow) throw new DiscoveryValidationError(404, 'STARTER_PACK_NOT_FOUND');

    const memberIds = Array.isArray(packRow.member_account_ids) ? packRow.member_account_ids : [];
    const profileMap = await loadProfilesMap(client, [packRow.creator_id, ...memberIds]);

    const visibleMemberIds = [];
    if (memberIds.length > 0) {
      const { rows: mRows } = await client.query(
        `SELECT psp.account_id, psp.handle, psp.stage_name, psp.bio, psp.craft_id, psp.department, psp.craft_label
         FROM mf_profile.public_search_profiles psp
         WHERE psp.account_id = ANY($1::uuid[])
           AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(psp.account_id, $2))`,
        [memberIds, actorId],
      );
      const visibleMap = new Map(mRows.map(r => [r.account_id, r]));
      const followedSet = new Set();
      if (actorId) {
        const { rows: fRows } = await client.query(
          'SELECT target_id FROM mf_community.follow_edge WHERE follower_id = $1 AND target_id = ANY($2::uuid[])',
          [actorId, memberIds],
        );
        for (const f of fRows) followedSet.add(f.target_id);
      }
      for (const mid of memberIds) {
        const prof = visibleMap.get(mid);
        if (!prof) continue;
        visibleMemberIds.push({
          accountId: prof.account_id,
          handle: prof.handle,
          stageName: prof.stage_name,
          bio: prof.bio ?? '',
          craftId: prof.craft_id,
          department: prof.department,
          craftLabel: prof.craft_label,
          viewerFollowing: followedSet.has(prof.account_id),
        });
      }
    }

    const feedIds = Array.isArray(packRow.feed_ids) ? packRow.feed_ids : [];
    let visibleFeeds = [];
    if (feedIds.length > 0) {
      const { rows: fRows } = await client.query(
        `SELECT fc.*
         FROM mf_community.feed_config fc
         WHERE fc.id = ANY($1::uuid[])
           AND (
             fc.account_id = $2
             OR (
               fc.is_public = true
               AND fc.archived = false
               AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(fc.account_id, $2))
             )
           )`,
        [feedIds, actorId],
      );
      const feedCreators = await loadProfilesMap(client, fRows.map(f => f.account_id));
      const fMap = new Map(fRows.map(f => [f.id, formatFeedConfigRow(f, feedCreators.get(f.account_id))]));
      visibleFeeds = feedIds.map(fid => fMap.get(fid)).filter(Boolean);
    }

    const packUrl = `${origin}/starter-packs/${encodeURIComponent(packRow.slug)}`;
    const qr = encodeQrSvg(packUrl, { title: `QR for ${packRow.title}` });
    const creatorProf = profileMap.get(packRow.creator_id);
    const summary = formatStarterPackSummary(packRow, creatorProf);

    return [200, {
      starterPack: {
        ...summary,
        feedIds: visibleFeeds.map(f => f.id),
        qrSvg: qr.svg,
        qrPath: `/api/proxy/discovery/starter-packs/qr?slug=${encodeURIComponent(packRow.slug)}`,
        shareUrl: packUrl,
      },
      members: visibleMemberIds,
      feeds: visibleFeeds,
    }];
  }

  if (route === 'starter-packs/qr' && method === 'GET') {
    const rawId = params.get('id');
    const rawSlug = params.get('slug');
    if (!rawId && !rawSlug) throw new DiscoveryValidationError(400, 'STARTER_PACK_IDENTIFIER_REQUIRED');

    let packRow = null;
    if (rawId) {
      const id = asUuid(rawId, 'pack_id');
      const { rows: [r] } = await client.query(
        `SELECT sp.id, sp.slug, sp.title
         FROM mf_community.starter_pack sp
         JOIN mf_profile.public_search_profiles psp ON psp.account_id = sp.creator_id
         WHERE sp.id = $1
           AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(sp.creator_id, $2))`,
        [id, actorId],
      );
      packRow = r ?? null;
    } else {
      const slug = stripBidiChars(rawSlug).trim().toLowerCase();
      if (!slug) throw new DiscoveryValidationError(400, 'INVALID_SLUG');
      const { rows: [r] } = await client.query(
        `SELECT sp.id, sp.slug, sp.title
         FROM mf_community.starter_pack sp
         JOIN mf_profile.public_search_profiles psp ON psp.account_id = sp.creator_id
         WHERE sp.slug = $1
           AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(sp.creator_id, $2))`,
        [slug, actorId],
      );
      packRow = r ?? null;
    }
    if (!packRow) throw new DiscoveryValidationError(404, 'STARTER_PACK_NOT_FOUND');

    const packUrl = `${origin}/starter-packs/${encodeURIComponent(packRow.slug)}`;
    const qr = encodeQrSvg(packUrl, { title: `QR for ${packRow.title}` });
    return [200, qr.svg, { 'content-type': 'image/svg+xml; charset=utf-8' }];
  }

  if (route === 'starter-packs/upsert' && method === 'POST') {
    if (!actorId) throw new DiscoveryValidationError(401, 'UNAUTHORIZED');
    const v = validateStarterPackInput(body);

    const resolvedIds = [...v.memberAccountIds];
    const seen = new Set(resolvedIds);

    if (v.memberHandles.length > 0) {
      const { rows: hRows } = await client.query(
        'SELECT account_id, handle FROM mf_profile.public_search_profiles WHERE lower(handle) = ANY($1::text[])',
        [v.memberHandles],
      );
      const byHandle = new Map(hRows.map(r => [String(r.handle).toLowerCase(), r.account_id]));
      for (const h of v.memberHandles) {
        const acctId = byHandle.get(h);
        if (!acctId) throw new DiscoveryValidationError(404, 'MEMBER_NOT_FOUND', { handle: h });
        if (!seen.has(acctId)) {
          seen.add(acctId);
          resolvedIds.push(acctId);
        }
      }
    }

    if (resolvedIds.length > 50) {
      throw new DiscoveryValidationError(400, 'TOO_MANY_MEMBERS');
    }

    if (resolvedIds.length > 0) {
      const { rows: activeRows } = await client.query(
        'SELECT account_id FROM mf_profile.public_search_profiles WHERE account_id = ANY($1::uuid[])',
        [resolvedIds],
      );
      if (activeRows.length !== resolvedIds.length) {
        throw new DiscoveryValidationError(400, 'INVALID_MEMBER_ID');
      }
    }

    if (v.feedIds.length > 0) {
      const { rows: feedRows } = await client.query(
        'SELECT id, account_id, is_public, archived FROM mf_community.feed_config WHERE id = ANY($1::uuid[])',
        [v.feedIds],
      );
      const byFeedId = new Map(feedRows.map(f => [f.id, f]));
      for (const fid of v.feedIds) {
        const fRow = byFeedId.get(fid);
        if (!fRow) {
          throw new DiscoveryValidationError(400, 'INVALID_FEED_ID', { feedId: fid });
        }
        if (fRow.account_id !== actorId && (!fRow.is_public || fRow.archived)) {
          throw new DiscoveryValidationError(403, 'FORBIDDEN', { feedId: fid });
        }
      }
    }

    if (v.packId) {
      const { rows: [existing] } = await client.query(
        'SELECT * FROM mf_community.starter_pack WHERE id = $1 FOR UPDATE',
        [v.packId],
      );
      if (!existing) throw new DiscoveryValidationError(404, 'STARTER_PACK_NOT_FOUND');
      if (existing.creator_id !== actorId) throw new DiscoveryValidationError(403, 'FORBIDDEN');

      const { rows: [updated] } = await client.query(
        `UPDATE mf_community.starter_pack
         SET slug = $2,
             title = $3,
             description = $4,
             member_account_ids = $5::uuid[],
             feed_ids = $6::uuid[],
             updated_at = pg_catalog.clock_timestamp()
         WHERE id = $1
         RETURNING *`,
        [v.packId, v.slug, v.title, v.description, resolvedIds, v.feedIds],
      );
      const profMap = await loadProfilesMap(client, [actorId]);
      return [200, { starterPack: formatStarterPackSummary(updated, profMap.get(actorId)) }];
    }

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.starter_pack (creator_id, slug, title, description, member_account_ids, feed_ids)
       VALUES ($1, $2, $3, $4, $5::uuid[], $6::uuid[])
       RETURNING *`,
      [actorId, v.slug, v.title, v.description, resolvedIds, v.feedIds],
    );
    const profMap = await loadProfilesMap(client, [actorId]);
    return [201, { starterPack: formatStarterPackSummary(created, profMap.get(actorId)) }];
  }

  if (route === 'starter-packs/delete' && method === 'POST') {
    if (!actorId) throw new DiscoveryValidationError(401, 'UNAUTHORIZED');
    const rawPackId = body.packId ?? body.id;
    const rawSlug = body.slug;

    let existing = null;
    if (rawPackId !== undefined && rawPackId !== null && rawPackId !== '') {
      const packId = asUuid(rawPackId, 'pack_id');
      const { rows: [r] } = await client.query(
        'SELECT id, creator_id FROM mf_community.starter_pack WHERE id = $1 FOR UPDATE',
        [packId],
      );
      existing = r ?? null;
    } else if (typeof rawSlug === 'string' && rawSlug.trim()) {
      const slug = stripBidiChars(rawSlug).trim().toLowerCase();
      const { rows: [r] } = await client.query(
        'SELECT id, creator_id FROM mf_community.starter_pack WHERE slug = $1 FOR UPDATE',
        [slug],
      );
      existing = r ?? null;
    } else {
      throw new DiscoveryValidationError(400, 'STARTER_PACK_IDENTIFIER_REQUIRED');
    }

    if (!existing) throw new DiscoveryValidationError(404, 'STARTER_PACK_NOT_FOUND');
    if (existing.creator_id !== actorId) throw new DiscoveryValidationError(403, 'FORBIDDEN');

    await client.query('DELETE FROM mf_community.starter_pack WHERE id = $1', [existing.id]);
    return [200, { deleted: true, packId: existing.id }];
  }

  if (route === 'starter-packs/bulk-follow' && method === 'POST') {
    if (!actorId) throw new DiscoveryValidationError(401, 'UNAUTHORIZED');
    let packId = body.packId ?? body.id ?? null;
    if (packId !== null && packId !== '') {
      packId = asUuid(packId, 'pack_id');
    } else if (typeof body.slug === 'string' && body.slug.trim()) {
      const slug = stripBidiChars(body.slug).trim().toLowerCase();
      const { rows: [r] } = await client.query(
        'SELECT id FROM mf_community.starter_pack WHERE slug = $1',
        [slug],
      );
      if (!r) throw new DiscoveryValidationError(404, 'STARTER_PACK_NOT_FOUND');
      packId = r.id;
    } else {
      throw new DiscoveryValidationError(400, 'STARTER_PACK_IDENTIFIER_REQUIRED');
    }

    const { rows: [row] } = await client.query(
      'SELECT mf_community.bulk_follow_starter_pack($1::uuid) AS res',
      [packId],
    );
    const res = row?.res ?? {};
    const skipped = Array.isArray(res.skippedBlockedOrSelfIds) ? res.skippedBlockedOrSelfIds : [];
    return [200, {
      packId: res.packId ?? packId,
      followedAccountIds: Array.isArray(res.followedAccountIds) ? res.followedAccountIds : [],
      newlyFollowedCount: Number(res.newlyFollowedCount ?? 0),
      skippedBlockedOrSelfIds: skipped,
      skippedCount: skipped.length,
    }];
  }

  // ============================================================================
  // 2. Curated Collections
  // ============================================================================
  if (route === 'collections' && method === 'GET') {
    const mine = ['1', 'true'].includes(String(params.get('mine') || '').toLowerCase());
    if (mine && !actorId) throw new DiscoveryValidationError(401, 'UNAUTHORIZED');

    const rawOwner = params.get('ownerHandle') ?? params.get('owner');
    const ownerHandle = rawOwner ? stripBidiChars(rawOwner).trim().replace(/^@+/, '').toLowerCase() : null;
    const rawLimit = params.get('limit');
    const limit = rawLimit !== null ? parseStrictPositiveInt(rawLimit, 'INVALID_LIMIT') : 20;
    if (limit > 50) throw new DiscoveryValidationError(400, 'INVALID_LIMIT');
    const { cursorTs, cursorId } = parseTsIdCursor(params.get('cursor'));

    const conditions = [];
    const values = [];
    const push = (v) => { values.push(v); return `$${values.length}`; };

    if (mine) {
      conditions.push(`cc.owner_id = ${push(actorId)}`);
    } else {
      const pActor = push(actorId);
      conditions.push("cc.visibility = 'public'");
      conditions.push(`(${pActor}::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(cc.owner_id, ${pActor}))`);
    }
    if (ownerHandle) {
      conditions.push(`lower(psp.handle) = ${push(ownerHandle)}`);
    }
    if (cursorTs) {
      const pTs = push(cursorTs);
      if (cursorId) {
        const pId = push(cursorId);
        conditions.push(`(cc.created_at, cc.id) < (${pTs}::timestamptz, ${pId}::uuid)`);
      } else {
        conditions.push(`cc.created_at < ${pTs}::timestamptz`);
      }
    }

    const pLimit = push(limit + 1);
    const ownerJoin = mine ? 'LEFT JOIN' : 'JOIN';
    const { rows } = await client.query(
      `SELECT cc.*,
              psp.handle AS owner_handle,
              psp.stage_name AS owner_stage_name,
              to_char(cc.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts
       FROM mf_community.curated_collection cc
       ${ownerJoin} mf_profile.public_search_profiles psp ON psp.account_id = cc.owner_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY cc.created_at DESC, cc.id DESC
       LIMIT ${pLimit}`,
      values,
    );

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const collections = sliced.map(r => formatCollectionSummary(r, {
      handle: r.owner_handle,
      stage_name: r.owner_stage_name,
    }));
    const nextCursor = hasMore && sliced.length > 0
      ? `${sliced[sliced.length - 1].cursor_ts}|${sliced[sliced.length - 1].id}`
      : null;

    return [200, { collections, nextCursor }];
  }

  if (route === 'collections/detail' && method === 'GET') {
    const rawId = params.get('id');
    const rawSlug = params.get('slug');
    const rawOwner = params.get('ownerHandle') ?? params.get('owner');
    const ownerHandle = rawOwner ? stripBidiChars(rawOwner).trim().replace(/^@+/, '').toLowerCase() : null;

    let colId = rawId ? asUuid(rawId, 'collection_id') : null;
    let slug = rawSlug ? stripBidiChars(rawSlug).trim().toLowerCase() : null;
    if (!colId && !slug) throw new DiscoveryValidationError(400, 'COLLECTION_IDENTIFIER_REQUIRED');

    const { rows: [colRow] } = await client.query(
      'SELECT * FROM mf_community.get_curated_collection_by_id_or_slug($1::uuid, $2::text, $3::text)',
      [colId, ownerHandle, slug],
    );
    if (!colRow) throw new DiscoveryValidationError(404, 'COLLECTION_NOT_FOUND');

    const ownerProfiles = await loadProfilesMap(client, [colRow.owner_id]);
    if (colRow.owner_id !== actorId) {
      if (!ownerProfiles.has(colRow.owner_id)) {
        throw new DiscoveryValidationError(404, 'COLLECTION_NOT_FOUND');
      }
      if (actorId) {
        const { rows: [blk] } = await client.query(
          'SELECT mf_community.is_author_blocked_for_viewer($1::uuid, $2::uuid) AS blocked',
          [colRow.owner_id, actorId],
        );
        if (blk?.blocked) throw new DiscoveryValidationError(404, 'COLLECTION_NOT_FOUND');
      }
    }
    const items = await hydrateCollectionItemsForViewer(client, colRow, actorId);
    const summary = formatCollectionSummary(colRow, ownerProfiles.get(colRow.owner_id));

    return [200, {
      collection: {
        ...summary,
        itemIds: items.map(i => i.id),
        itemCount: items.length,
        viewerIsOwner: Boolean(actorId && colRow.owner_id === actorId),
      },
      items,
    }];
  }

  if (route === 'collections/upsert' && method === 'POST') {
    if (!actorId) throw new DiscoveryValidationError(401, 'UNAUTHORIZED');
    const v = validateCollectionInput(body);

    if (v.collectionId) {
      const { rows: [existing] } = await client.query(
        'SELECT * FROM mf_community.curated_collection WHERE id = $1 FOR UPDATE',
        [v.collectionId],
      );
      if (!existing) throw new DiscoveryValidationError(404, 'COLLECTION_NOT_FOUND');
      if (existing.owner_id !== actorId) throw new DiscoveryValidationError(403, 'FORBIDDEN');

      let itemsJson = Array.isArray(existing.items_json) ? existing.items_json : [];
      let itemIds = Array.isArray(existing.item_ids) ? existing.item_ids : [];
      if (v.items !== null) {
        const resolved = await resolveCollectionItems(client, actorId, v.items, v.itemKind);
        itemsJson = resolved.itemsJson;
        itemIds = resolved.itemIds;
      }

      const { rows: [updated] } = await client.query(
        `UPDATE mf_community.curated_collection
         SET title = $2,
             slug = $3,
             description = $4,
             visibility = $5,
             item_kind = $6,
             items_json = $7::jsonb,
             item_ids = $8::uuid[],
             updated_at = pg_catalog.clock_timestamp()
         WHERE id = $1
         RETURNING *`,
        [v.collectionId, v.title, v.slug, v.description, v.visibility, v.itemKind, JSON.stringify(itemsJson), itemIds],
      );
      const profMap = await loadProfilesMap(client, [actorId]);
      return [200, { collection: formatCollectionSummary(updated, profMap.get(actorId)) }];
    }

    const resolved = v.items !== null
      ? await resolveCollectionItems(client, actorId, v.items, v.itemKind)
      : { itemsJson: [], itemIds: [] };

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.curated_collection (
         owner_id, slug, title, description, visibility, item_kind, items_json, item_ids
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::uuid[])
       RETURNING *`,
      [actorId, v.slug, v.title, v.description, v.visibility, v.itemKind, JSON.stringify(resolved.itemsJson), resolved.itemIds],
    );
    const profMap = await loadProfilesMap(client, [actorId]);
    return [201, { collection: formatCollectionSummary(created, profMap.get(actorId)) }];
  }

  if (route === 'collections/items' && method === 'POST') {
    if (!actorId) throw new DiscoveryValidationError(401, 'UNAUTHORIZED');
    const v = validateCollectionItemsMutation(body);

    const { rows: [existing] } = await client.query(
      'SELECT * FROM mf_community.curated_collection WHERE id = $1 FOR UPDATE',
      [v.collectionId],
    );
    if (!existing) throw new DiscoveryValidationError(404, 'COLLECTION_NOT_FOUND');
    if (existing.owner_id !== actorId) throw new DiscoveryValidationError(403, 'FORBIDDEN');

    let itemsJson = Array.isArray(existing.items_json) && existing.items_json.length > 0
      ? [...existing.items_json]
      : (Array.isArray(existing.item_ids)
          ? existing.item_ids.map(id => ({
              type: existing.item_kind && existing.item_kind !== 'mixed' ? existing.item_kind : 'post',
              id,
              note: '',
            }))
          : []);

    if (v.op === 'add') {
      const resolved = await resolveCollectionItems(client, actorId, v.items, existing.item_kind ?? 'mixed');
      const byKey = new Map(itemsJson.map(it => [`${it.type}:${it.id}`, it]));
      for (const next of resolved.itemsJson) {
        const key = `${next.type}:${next.id}`;
        if (byKey.has(key)) {
          byKey.get(key).note = next.note || byKey.get(key).note || '';
        } else {
          itemsJson.push(next);
          byKey.set(key, next);
        }
      }
      if (itemsJson.length > 100) {
        throw new DiscoveryValidationError(400, 'TOO_MANY_COLLECTION_ITEMS');
      }
    } else if (v.op === 'remove') {
      const removeSet = new Set(v.itemIds);
      itemsJson = itemsJson.filter(it => !removeSet.has(it.id));
    } else if (v.op === 'reorder') {
      const byId = new Map();
      for (const it of itemsJson) {
        if (!byId.has(it.id)) byId.set(it.id, []);
        byId.get(it.id).push(it);
      }
      const reordered = [];
      const used = new Set();
      for (const id of v.orderedItemIds) {
        const bucket = byId.get(id);
        if (bucket) {
          reordered.push(...bucket);
          used.add(id);
        }
      }
      for (const it of itemsJson) {
        if (!used.has(it.id)) reordered.push(it);
      }
      itemsJson = reordered;
    }

    const itemIds = [...new Set(itemsJson.map(it => it.id).filter(Boolean))];
    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.curated_collection
       SET items_json = $2::jsonb,
           item_ids = $3::uuid[],
           updated_at = pg_catalog.clock_timestamp()
       WHERE id = $1
       RETURNING *`,
      [v.collectionId, JSON.stringify(itemsJson), itemIds],
    );
    const profMap = await loadProfilesMap(client, [actorId]);
    return [200, { collection: formatCollectionSummary(updated, profMap.get(actorId)), items: itemsJson }];
  }

  if (route === 'collections/delete' && method === 'POST') {
    if (!actorId) throw new DiscoveryValidationError(401, 'UNAUTHORIZED');
    const collectionId = asUuid(body.collectionId ?? body.id, 'collection_id');
    const { rows: [existing] } = await client.query(
      'SELECT id, owner_id FROM mf_community.curated_collection WHERE id = $1 FOR UPDATE',
      [collectionId],
    );
    if (!existing) throw new DiscoveryValidationError(404, 'COLLECTION_NOT_FOUND');
    if (existing.owner_id !== actorId) throw new DiscoveryValidationError(403, 'FORBIDDEN');

    await client.query('DELETE FROM mf_community.curated_collection WHERE id = $1', [collectionId]);
    return [200, { deleted: true, collectionId }];
  }

  // ============================================================================
  // 3. Custom Feeds (`feed_config` — ADR-009 FTS-first)
  // ============================================================================
  if (route === 'feeds/configs' && method === 'GET') {
    const mine = ['1', 'true'].includes(String(params.get('mine') || '').toLowerCase());
    if (mine && !actorId) throw new DiscoveryValidationError(401, 'UNAUTHORIZED');

    const conditions = [];
    const values = [];
    const push = (v) => { values.push(v); return `$${values.length}`; };

    if (mine) {
      conditions.push(`fc.account_id = ${push(actorId)}`);
    } else {
      const pActor = push(actorId);
      conditions.push('fc.archived = false');
      conditions.push('EXISTS (SELECT 1 FROM mf_profile.public_search_profiles psp WHERE psp.account_id = fc.account_id)');
      conditions.push(`(${pActor}::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(fc.account_id, ${pActor}))`);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await client.query(
      `SELECT fc.*
       FROM mf_community.feed_config fc
       ${whereSql}
       ORDER BY fc.is_default DESC, fc.updated_at DESC, fc.id ASC
       LIMIT 100`,
      values,
    );
    const profiles = await loadProfilesMap(client, rows.map(r => r.account_id));
    return [200, { configs: rows.map(r => formatFeedConfigRow(r, profiles.get(r.account_id))) }];
  }

  if (route === 'feeds/configs/upsert' && method === 'POST') {
    if (!actorId) throw new DiscoveryValidationError(401, 'UNAUTHORIZED');
    const v = validateFeedConfigInput(body);
    const weightsJson = JSON.stringify({
      recencyWeight: v.recencyWeight,
      tagWeight: v.tagWeight,
      followWeight: v.followWeight,
      ftsWeight: v.ftsWeight,
      diversityWeight: v.diversityWeight,
      lookbackHours: v.lookbackHours,
      targetingBucket: v.targetingBucket,
    });

    if (v.isDefault) {
      await client.query(
        'UPDATE mf_community.feed_config SET is_default = false WHERE account_id = $1 AND is_default = true',
        [actorId],
      );
    }

    if (v.configId) {
      const { rows: [existing] } = await client.query(
        'SELECT * FROM mf_community.feed_config WHERE id = $1 FOR UPDATE',
        [v.configId],
      );
      if (!existing) throw new DiscoveryValidationError(404, 'FEED_CONFIG_NOT_FOUND');
      if (existing.account_id !== actorId) throw new DiscoveryValidationError(403, 'FORBIDDEN');

      const { rows: [updated] } = await client.query(
        `UPDATE mf_community.feed_config
         SET name = $2,
             slug = $3,
             description = $4,
             targeting_bucket = $5,
             chronological_only = $6,
             is_public = $7,
             is_default = $8,
             lookback_hours = $9,
             recency_weight = $10,
             tag_weight = $11,
             follow_weight = $12,
             fts_weight = $13,
             diversity_weight = $14,
             include_tags = $15::text[],
             exclude_tags = $16::text[],
             languages = $17::text[],
             archived = $18,
             weights_json = $19::jsonb,
             semantic_search_enabled = false,
             updated_at = pg_catalog.clock_timestamp()
         WHERE id = $1
         RETURNING *`,
        [
          v.configId,
          v.name,
          v.slug,
          v.description,
          v.targetingBucket,
          v.chronologicalOnly,
          v.isPublic,
          v.isDefault,
          v.lookbackHours,
          v.recencyWeight,
          v.tagWeight,
          v.followWeight,
          v.ftsWeight,
          v.diversityWeight,
          v.includeTags,
          v.excludeTags,
          v.languages,
          v.archived,
          weightsJson,
        ],
      );
      const profMap = await loadProfilesMap(client, [actorId]);
      return [200, { config: formatFeedConfigRow(updated, profMap.get(actorId)) }];
    }

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.feed_config (
         account_id, name, slug, description, targeting_bucket, chronological_only,
         is_public, is_default, lookback_hours, recency_weight, tag_weight,
         follow_weight, fts_weight, diversity_weight, include_tags, exclude_tags,
         languages, archived, weights_json, semantic_search_enabled
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, $8, $9, $10, $11,
         $12, $13, $14, $15::text[], $16::text[],
         $17::text[], $18, $19::jsonb, false
       )
       RETURNING *`,
      [
        actorId,
        v.name,
        v.slug,
        v.description,
        v.targetingBucket,
        v.chronologicalOnly,
        v.isPublic,
        v.isDefault,
        v.lookbackHours,
        v.recencyWeight,
        v.tagWeight,
        v.followWeight,
        v.ftsWeight,
        v.diversityWeight,
        v.includeTags,
        v.excludeTags,
        v.languages,
        v.archived,
        weightsJson,
      ],
    );
    const profMap = await loadProfilesMap(client, [actorId]);
    return [201, { config: formatFeedConfigRow(created, profMap.get(actorId)) }];
  }

  if (route === 'feeds/configs/delete' && method === 'POST') {
    if (!actorId) throw new DiscoveryValidationError(401, 'UNAUTHORIZED');
    const configId = asUuid(body.configId ?? body.id, 'config_id');
    const { rows: [existing] } = await client.query(
      'SELECT id, account_id FROM mf_community.feed_config WHERE id = $1 FOR UPDATE',
      [configId],
    );
    if (!existing) throw new DiscoveryValidationError(404, 'FEED_CONFIG_NOT_FOUND');
    if (existing.account_id !== actorId) throw new DiscoveryValidationError(403, 'FORBIDDEN');
    await client.query('DELETE FROM mf_community.feed_config WHERE id = $1', [configId]);
    return [200, { deleted: true, configId }];
  }

  if (route === 'feeds/run' && method === 'GET') {
    const rawConfigId = params.get('configId');
    const rawSlug = params.get('slug');
    const q = stripBidiChars(params.get('q') ?? '').trim();
    const rawLimit = params.get('limit');
    const limit = rawLimit !== null ? parseStrictPositiveInt(rawLimit, 'INVALID_LIMIT') : 20;
    if (limit > 50) throw new DiscoveryValidationError(400, 'INVALID_LIMIT');

    let configRow = null;
    if (rawConfigId) {
      const configId = asUuid(rawConfigId, 'config_id');
      const { rows: [r] } = await client.query(
        'SELECT * FROM mf_community.feed_config WHERE id = $1',
        [configId],
      );
      if (!r) throw new DiscoveryValidationError(404, 'FEED_CONFIG_NOT_FOUND');
      configRow = r;
    } else if (rawSlug) {
      const slug = stripBidiChars(rawSlug).trim().toLowerCase();
      const { rows: [r] } = await client.query(
        `SELECT * FROM mf_community.feed_config
         WHERE slug = $1
         ORDER BY CASE WHEN account_id = $2 THEN 0 ELSE 1 END, updated_at DESC
         LIMIT 1`,
        [slug, actorId],
      );
      if (!r) throw new DiscoveryValidationError(404, 'FEED_CONFIG_NOT_FOUND');
      configRow = r;
    } else if (actorId) {
      const { rows: [r] } = await client.query(
        `SELECT * FROM mf_community.feed_config
         WHERE account_id = $1 AND archived = false
         ORDER BY is_default DESC, updated_at DESC
         LIMIT 1`,
        [actorId],
      );
      configRow = r ?? null;
    }

    const activeConfig = configRow
      ? formatFeedConfigRow(configRow)
      : {
          id: null,
          accountId: null,
          name: 'Discovery Default',
          slug: null,
          description: 'ADR-009 FTS-first default discovery feed',
          targetingBucket: params.get('targetingBucket') || 'all',
          chronologicalOnly: false,
          isPublic: true,
          isDefault: false,
          lookbackHours: 240,
          recencyWeight: 1.0,
          tagWeight: 1.0,
          followWeight: 1.5,
          ftsWeight: 2.0,
          diversityWeight: 0.5,
          includeTags: [],
          excludeTags: [],
          languages: [],
          semanticSearchEnabled: false,
          archived: false,
        };

    const scopeKey = actorId ?? 'anon';
    const filterKey = JSON.stringify({ configId: activeConfig.id, slug: activeConfig.slug, q, bucket: activeConfig.targetingBucket });
    const rawCursor = params.get('cursor');
    const decodedCursor = rawCursor
      ? decodeDiscoveryKeysetCursor({ cursor: rawCursor, expectedScopeKey: scopeKey, expectedFilterKey: filterKey })
      : null;

    if (decodedCursor) {
      if (
        !Number.isFinite(decodedCursor.score) ||
        !Number.isFinite(decodedCursor.ts) ||
        !Number.isFinite(decodedCursor.snapshotAt) ||
        decodedCursor.snapshotAt <= 0 ||
        !isUuid(decodedCursor.id)
      ) {
        throw new DiscoveryValidationError(400, 'INVALID_CURSOR');
      }
    }

    const snapshotAt = decodedCursor ? Number(decodedCursor.snapshotAt) : Date.now();
    const snapshotIso = new Date(snapshotAt).toISOString();

    const followedAuthorIds = new Set();
    if (actorId) {
      const { rows: fRows } = await client.query(
        'SELECT target_id FROM mf_community.follow_edge WHERE follower_id = $1',
        [actorId],
      );
      for (const f of fRows) followedAuthorIds.add(f.target_id);
    }

    const lookbackHours = activeConfig.lookbackHours;
    const postArgs = [lookbackHours, actorId, snapshotIso];
    const pushPostArg = (v) => {
      postArgs.push(v);
      return `$${postArgs.length}`;
    };
    let ftsRankExprPost = '0::real';
    let ftsWherePost = '';
    if (q) {
      const pQ = pushPostArg(q);
      const pLike = pushPostArg(`%${escapeLike(q)}%`);
      ftsRankExprPost = `pg_catalog.ts_rank(fp.search_document, pg_catalog.websearch_to_tsquery('simple'::regconfig, ${pQ}))`;
      ftsWherePost = `AND (fp.search_document @@ pg_catalog.websearch_to_tsquery('simple'::regconfig, ${pQ}) OR fp.title ILIKE ${pLike} ESCAPE '\\' OR fp.body ILIKE ${pLike} ESCAPE '\\')`;
    }
    let postKeysetWhere = '';
    let postSqlLimit = 200;
    if (activeConfig.chronologicalOnly) {
      postSqlLimit = limit + 1;
      if (decodedCursor) {
        const cursorTsIso = typeof decodedCursor.tsIso === 'string' && Number.isFinite(Date.parse(decodedCursor.tsIso))
          ? decodedCursor.tsIso
          : new Date(Number(decodedCursor.ts)).toISOString();
        const pCursorTs = pushPostArg(cursorTsIso);
        const pCursorId = pushPostArg(decodedCursor.id);
        postKeysetWhere = `AND (fp.created_at, fp.id) < (${pCursorTs}::timestamptz, ${pCursorId}::uuid)`;
      }
    }
    const pPostLimit = pushPostArg(postSqlLimit);

    const { rows: postRows } = await client.query(
      `SELECT fp.id, fp.author_id, fp.post_kind, fp.title, fp.body, fp.visibility,
              fp.content_warning, fp.language, fp.tags, fp.hashtags, fp.created_at,
              ${ftsRankExprPost} AS fts_rank
       FROM mf_community.feed_post fp
       WHERE fp.deleted_at IS NULL
         AND fp.moderation_state = 'VISIBLE'
         AND fp.created_at >= $3::timestamptz - ($1::integer * interval '1 hour')
         AND fp.created_at <= $3::timestamptz
         AND EXISTS (SELECT 1 FROM mf_profile.public_search_profiles psp WHERE psp.account_id = fp.author_id)
         AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(fp.author_id, $2))
         AND ($2::uuid IS NULL OR NOT EXISTS (
           SELECT 1 FROM mf_governance.thread_mute tm
           WHERE tm.account_id = $2::uuid
             AND tm.root_post_id = coalesce(fp.root_post_id, fp.id)
         ))
         AND (
           fp.visibility = 'PUBLIC'
           OR fp.author_id = $2
           OR (fp.visibility = 'FOLLOWERS' AND $2::uuid IS NOT NULL AND EXISTS (
             SELECT 1 FROM mf_community.follow_edge fe
             WHERE fe.follower_id = $2::uuid AND fe.target_id = fp.author_id
           ))
         )
         ${ftsWherePost}
         ${postKeysetWhere}
       ORDER BY fp.created_at DESC, fp.id DESC
       LIMIT ${pPostLimit}`,
      postArgs,
    );

    const artArgs = [lookbackHours, actorId, snapshotIso];
    const pushArtArg = (v) => {
      artArgs.push(v);
      return `$${artArgs.length}`;
    };
    let ftsRankExprArt = '0::real';
    let ftsWhereArt = '';
    if (q) {
      const pQ = pushArtArg(q);
      const pLike = pushArtArg(`%${escapeLike(q)}%`);
      ftsRankExprArt = `pg_catalog.ts_rank(a.search_document, pg_catalog.websearch_to_tsquery('simple'::regconfig, ${pQ}))`;
      ftsWhereArt = `AND (a.search_document @@ pg_catalog.websearch_to_tsquery('simple'::regconfig, ${pQ}) OR a.title ILIKE ${pLike} ESCAPE '\\' OR a.summary ILIKE ${pLike} ESCAPE '\\')`;
    }
    let artKeysetWhere = '';
    let artSqlLimit = 100;
    if (activeConfig.chronologicalOnly) {
      artSqlLimit = limit + 1;
      if (decodedCursor) {
        const cursorTsIso = typeof decodedCursor.tsIso === 'string' && Number.isFinite(Date.parse(decodedCursor.tsIso))
          ? decodedCursor.tsIso
          : new Date(Number(decodedCursor.ts)).toISOString();
        const pCursorTs = pushArtArg(cursorTsIso);
        const pCursorId = pushArtArg(decodedCursor.id);
        artKeysetWhere = `AND (coalesce(a.published_at, a.created_at), a.id) < (${pCursorTs}::timestamptz, ${pCursorId}::uuid)`;
      }
    }
    const pArtLimit = pushArtArg(artSqlLimit);

    const { rows: artRows } = await client.query(
      `SELECT a.id, a.author_id, a.slug, a.title, a.summary, a.tags, a.reading_time_minutes,
              coalesce(a.published_at, a.created_at) AS effective_at,
              ${ftsRankExprArt} AS fts_rank
       FROM mf_community.article a
       WHERE a.status = 'PUBLISHED'
         AND coalesce(a.published_at, a.created_at) >= $3::timestamptz - ($1::integer * interval '1 hour')
         AND coalesce(a.published_at, a.created_at) <= $3::timestamptz
         AND EXISTS (SELECT 1 FROM mf_profile.public_search_profiles psp WHERE psp.account_id = a.author_id)
         AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(a.author_id, $2))
         ${ftsWhereArt}
         ${artKeysetWhere}
       ORDER BY effective_at DESC, a.id DESC
       LIMIT ${pArtLimit}`,
      artArgs,
    );

    const customFilters = await loadActiveCustomFilters(client, actorId);
    const authorProfiles = await loadProfilesMap(client, [
      ...postRows.map(r => r.author_id),
      ...artRows.map(r => r.author_id),
    ]);

    const candidates = [];
    for (const r of postRows) {
      const hay = `${r.title ?? ''}\n${r.body ?? ''}\n${r.content_warning ?? ''}`;
      const fm = customFilters.length > 0 ? evaluateCustomFilters(hay, customFilters, 'feed', snapshotAt, { statusId: r.id }) : { action: 'none', matched: [] };
      if (fm.action === 'hide') continue;
      const prof = authorProfiles.get(r.author_id);
      candidates.push({
        itemType: 'post',
        id: r.id,
        authorId: r.author_id,
        authorHandle: prof?.handle ?? null,
        authorStageName: prof?.stage_name ?? null,
        postKind: r.post_kind,
        title: r.title ?? '',
        body: r.body,
        contentWarning: r.content_warning ?? '',
        language: r.language ?? 'en',
        tags: Array.isArray(r.tags) ? r.tags : [],
        hashtags: Array.isArray(r.hashtags) ? r.hashtags : [],
        createdAt: r.created_at,
        ftsRank: Number(r.fts_rank ?? 0),
        ...(fm.action === 'warn' || fm.action === 'blur' ? { filterMatch: fm } : {}),
      });
    }
    for (const r of artRows) {
      const hay = `${r.title ?? ''}\n${r.summary ?? ''}`;
      const fm = customFilters.length > 0 ? evaluateCustomFilters(hay, customFilters, 'feed', snapshotAt, { statusId: r.id }) : { action: 'none', matched: [] };
      if (fm.action === 'hide') continue;
      const prof = authorProfiles.get(r.author_id);
      candidates.push({
        itemType: 'article',
        id: r.id,
        slug: r.slug,
        authorId: r.author_id,
        authorHandle: prof?.handle ?? null,
        authorStageName: prof?.stage_name ?? null,
        title: r.title,
        summary: r.summary ?? '',
        language: 'en',
        tags: Array.isArray(r.tags) ? r.tags : [],
        hashtags: [],
        readingTimeMinutes: Number(r.reading_time_minutes ?? 1),
        createdAt: r.effective_at,
        ftsRank: Number(r.fts_rank ?? 0),
        ...(fm.action === 'warn' || fm.action === 'blur' ? { filterMatch: fm } : {}),
      });
    }

    const ranked = scoreFeedItems(candidates, activeConfig, { nowMs: snapshotAt, followedAuthorIds });
    const getItemTsMs = (item) => (
      Number.isFinite(Date.parse(item.createdAt))
        ? Date.parse(item.createdAt)
        : Number(item.createdAtMs ?? snapshotAt)
    );
    const getItemTsIso = (item) => {
      if (item.createdAt instanceof Date) return item.createdAt.toISOString();
      const ms = getItemTsMs(item);
      return new Date(ms).toISOString();
    };

    const filteredRanked = decodedCursor && !activeConfig.chronologicalOnly
      ? ranked.filter((item) => {
          const itemScore = Number(item.score ?? 0);
          const cursorScore = Number(decodedCursor.score);
          if (itemScore < cursorScore) return true;
          if (itemScore > cursorScore) return false;
          const itemTs = getItemTsMs(item);
          const cursorTs = Number(decodedCursor.ts);
          if (itemTs < cursorTs) return true;
          if (itemTs > cursorTs) return false;
          return String(item.id).localeCompare(String(decodedCursor.id)) < 0;
        })
      : ranked;

    const page = filteredRanked.slice(0, limit);
    const hasMore = filteredRanked.length > limit;
    const lastItem = page[page.length - 1];
    const nextCursor = hasMore && lastItem
      ? encodeDiscoveryKeysetCursor({
          payload: {
            score: Number(lastItem.score ?? 0),
            ts: getItemTsMs(lastItem),
            tsIso: getItemTsIso(lastItem),
            id: lastItem.id,
            snapshotAt,
          },
          scopeKey,
          filterKey,
        })
      : null;

    return [200, {
      config: activeConfig,
      targetingBucket: activeConfig.targetingBucket,
      items: page,
      nextCursor,
    }];
  }

  // ============================================================================
  // 4. Search Operators & Trends
  // ============================================================================
  if (route === 'search' && method === 'GET') {
    const rawQ = params.get('q') ?? '';
    const type = String(params.get('type') ?? 'all').trim().toLowerCase();
    if (!VALID_SEARCH_TYPES.has(type)) {
      throw new DiscoveryValidationError(400, 'INVALID_SEARCH_TYPE');
    }
    const rawLimit = params.get('limit');
    const limit = rawLimit !== null ? parseStrictPositiveInt(rawLimit, 'INVALID_LIMIT') : 20;
    if (limit > 50) throw new DiscoveryValidationError(400, 'INVALID_LIMIT');

    const parsed = parseSearchOperators(rawQ);
    const scopeKey = actorId ?? 'anon';
    const filterKey = JSON.stringify({ q: rawQ, type });
    const rawCursor = params.get('cursor');
    let prevBuckets = null;
    if (rawCursor) {
      const decoded = decodeDiscoveryKeysetCursor({ cursor: rawCursor, expectedScopeKey: scopeKey, expectedFilterKey: filterKey });
      if (decoded.v !== 2 || !decoded.buckets || typeof decoded.buckets !== 'object' || Array.isArray(decoded.buckets)) {
        throw new DiscoveryValidationError(400, 'INVALID_CURSOR');
      }
      prevBuckets = decoded.buckets;
    }

    const toIsoTs = (val) => {
      if (val instanceof Date) return val.toISOString();
      const ms = Date.parse(String(val ?? ''));
      return Number.isFinite(ms) ? new Date(ms).toISOString() : '1970-01-01T00:00:00.000Z';
    };
    const parseCursorTs = (val) => {
      if (typeof val !== 'string' || !Number.isFinite(Date.parse(val))) {
        throw new DiscoveryValidationError(400, 'INVALID_CURSOR');
      }
      return new Date(Date.parse(val)).toISOString();
    };
    const parseCursorRank = (val) => {
      const n = Number(val);
      if (!Number.isFinite(n)) throw new DiscoveryValidationError(400, 'INVALID_CURSOR');
      return n;
    };
    const parseCursorUuid = (val) => {
      if (!isUuid(val)) throw new DiscoveryValidationError(400, 'INVALID_CURSOR');
      return String(val).trim();
    };
    const parseCursorCount = (val) => {
      if (!Number.isInteger(val) || val < 0) throw new DiscoveryValidationError(400, 'INVALID_CURSOR');
      return val;
    };

    let fromAccountIds = null;
    if (parsed.fromHandles.length > 0) {
      const { rows: fRows } = await client.query(
        `SELECT account_id
         FROM mf_profile.public_search_profiles
         WHERE lower(handle) = ANY($1::text[])
           AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(account_id, $2))`,
        [parsed.fromHandles, actorId],
      );
      fromAccountIds = fRows.map(r => r.account_id);
      if (fromAccountIds.length === 0) {
        return [200, {
          query: rawQ,
          operators: parsed.operators,
          type,
          posts: [],
          articles: [],
          starterPacks: [],
          profiles: [],
          opportunities: [],
          nextCursor: null,
        }];
      }
    }

    const customFilters = await loadActiveCustomFilters(client, actorId);
    let posts = [];
    let articles = [];
    let starterPacks = [];
    let profiles = [];
    let opportunities = [];
    const nextBuckets = {};

    // 4.1 Posts (`feed_post`)
    if (type === 'all' || type === 'posts') {
      const prevPost = prevBuckets?.posts;
      if (prevPost?.done === true) {
        nextBuckets.posts = { done: true };
      } else {
        const conds = [
          'fp.deleted_at IS NULL',
          "fp.moderation_state = 'VISIBLE'",
        ];
        const vals = [];
        const push = (v) => { vals.push(v); return `$${vals.length}`; };

        const pActor = push(actorId);
        conds.push('EXISTS (SELECT 1 FROM mf_profile.public_search_profiles psp WHERE psp.account_id = fp.author_id)');
        conds.push(`($1::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(fp.author_id, ${pActor}))`);
        conds.push(`(${pActor}::uuid IS NULL OR NOT EXISTS (
          SELECT 1 FROM mf_governance.thread_mute tm
          WHERE tm.account_id = ${pActor}::uuid
            AND tm.root_post_id = coalesce(fp.root_post_id, fp.id)
        ))`);
        conds.push(`(
          fp.visibility = 'PUBLIC'
          OR fp.author_id = ${pActor}
          OR (fp.visibility = 'FOLLOWERS' AND ${pActor}::uuid IS NOT NULL AND EXISTS (
            SELECT 1 FROM mf_community.follow_edge fe
            WHERE fe.follower_id = ${pActor}::uuid AND fe.target_id = fp.author_id
          ))
          OR (fp.visibility = 'DIRECT' AND ${pActor}::uuid IS NOT NULL AND ${pActor}::uuid = ANY(fp.mention_account_ids))
        )`);

        if (fromAccountIds) {
          conds.push(`fp.author_id = ANY(${push(fromAccountIds)}::uuid[])`);
        }
        for (const tag of parsed.tags) {
          const pTag = push(tag);
          conds.push(`(${pTag} = ANY(fp.tags) OR ${pTag} = ANY(fp.hashtags))`);
        }
        if (parsed.hasMedia) {
          conds.push(`EXISTS (
            SELECT 1 FROM mf_community.feed_post_attachment fpa
            WHERE fpa.post_id = fp.id
              AND fpa.attachment_kind = 'IMAGE'
              AND (
                mf_community.get_attachment_scan_status(fpa.id) = 'CLEARED'
                OR mf_community.get_cleared_attachment_preview(fpa.id) IS NOT NULL
              )
          )`);
        }
        if (parsed.lang) {
          conds.push(`lower(fp.language) = ${push(parsed.lang)}`);
        }
        if (parsed.since) {
          conds.push(`fp.created_at >= ${push(parsed.since)}::timestamptz`);
        }
        if (parsed.until) {
          conds.push(`fp.created_at <= ${push(parsed.until)}::timestamptz`);
        }
        let rankExpr = '0::real';
        if (parsed.freeText) {
          const pQ = push(parsed.freeText);
          const pLike = push(`%${escapeLike(parsed.freeText)}%`);
          rankExpr = `pg_catalog.ts_rank(fp.search_document, pg_catalog.websearch_to_tsquery('simple'::regconfig, ${pQ}))`;
          conds.push(`(fp.search_document @@ pg_catalog.websearch_to_tsquery('simple'::regconfig, ${pQ}) OR fp.title ILIKE ${pLike} ESCAPE '\\' OR fp.body ILIKE ${pLike} ESCAPE '\\')`);
        }
        if (prevPost) {
          const pRank = push(parseCursorRank(prevPost.rank));
          const pTs = push(parseCursorTs(prevPost.ts));
          const pId = push(parseCursorUuid(prevPost.id));
          conds.push(`(${rankExpr}, fp.created_at, fp.id) < (${pRank}::real, ${pTs}::timestamptz, ${pId}::uuid)`);
        }

        const pLimit = push(limit + 1);
        const { rows: pRows } = await client.query(
          `SELECT fp.id, fp.author_id, fp.post_kind, fp.title, fp.body, fp.visibility,
                  fp.content_warning, fp.language, fp.tags, fp.hashtags, fp.created_at,
                  ${rankExpr} AS rank
           FROM mf_community.feed_post fp
           WHERE ${conds.join(' AND ')}
           ORDER BY rank DESC, fp.created_at DESC, fp.id DESC
           LIMIT ${pLimit}`,
          vals,
        );
        const hasMorePosts = pRows.length > limit;
        const sliced = pRows.slice(0, limit);
        if (hasMorePosts && sliced.length > 0) {
          const last = sliced[sliced.length - 1];
          nextBuckets.posts = {
            rank: Number(last.rank ?? 0),
            ts: toIsoTs(last.created_at),
            id: last.id,
            done: false,
          };
        } else {
          nextBuckets.posts = { done: true };
        }
        const profMap = await loadProfilesMap(client, sliced.map(r => r.author_id));
        for (const r of sliced) {
          const hay = `${r.title ?? ''}\n${r.body ?? ''}\n${r.content_warning ?? ''}`;
          const fm = customFilters.length > 0 ? evaluateCustomFilters(hay, customFilters, 'search', Date.now(), { statusId: r.id }) : { action: 'none', matched: [] };
          if (fm.action === 'hide') continue;
          const prof = profMap.get(r.author_id);
          posts.push({
            id: r.id,
            authorId: r.author_id,
            authorHandle: prof?.handle ?? null,
            authorStageName: prof?.stage_name ?? null,
            postKind: r.post_kind,
            title: r.title ?? '',
            body: r.body,
            visibility: r.visibility,
            contentWarning: r.content_warning ?? '',
            language: r.language ?? 'en',
            tags: Array.isArray(r.tags) ? r.tags : [],
            hashtags: Array.isArray(r.hashtags) ? r.hashtags : [],
            createdAt: r.created_at,
            rank: Number(r.rank ?? 0),
            ...(fm.action === 'warn' || fm.action === 'blur' ? { filterMatch: fm } : {}),
          });
        }
      }
    }

    // 4.2 Articles (`article`)
    if (type === 'all' || type === 'articles') {
      const prevArt = prevBuckets?.articles;
      if (prevArt?.done === true) {
        nextBuckets.articles = { done: true };
      } else {
        const conds = ["a.status = 'PUBLISHED'"];
        const vals = [];
        const push = (v) => { vals.push(v); return `$${vals.length}`; };

        const pActor = push(actorId);
        conds.push('EXISTS (SELECT 1 FROM mf_profile.public_search_profiles psp WHERE psp.account_id = a.author_id)');
        conds.push(`(${pActor}::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(a.author_id, ${pActor}))`);

        if (fromAccountIds) {
          conds.push(`a.author_id = ANY(${push(fromAccountIds)}::uuid[])`);
        }
        for (const tag of parsed.tags) {
          conds.push(`${push(tag)} = ANY(a.tags)`);
        }
        if (parsed.hasMedia) {
          conds.push('a.cover_image_url IS NOT NULL');
        }
        if (parsed.since) {
          conds.push(`coalesce(a.published_at, a.created_at) >= ${push(parsed.since)}::timestamptz`);
        }
        if (parsed.until) {
          conds.push(`coalesce(a.published_at, a.created_at) <= ${push(parsed.until)}::timestamptz`);
        }
        let rankExpr = '0::real';
        if (parsed.freeText) {
          const pQ = push(parsed.freeText);
          const pLike = push(`%${escapeLike(parsed.freeText)}%`);
          rankExpr = `pg_catalog.ts_rank(a.search_document, pg_catalog.websearch_to_tsquery('simple'::regconfig, ${pQ}))`;
          conds.push(`(a.search_document @@ pg_catalog.websearch_to_tsquery('simple'::regconfig, ${pQ}) OR a.title ILIKE ${pLike} ESCAPE '\\' OR a.summary ILIKE ${pLike} ESCAPE '\\')`);
        }
        if (prevArt) {
          const pRank = push(parseCursorRank(prevArt.rank));
          const pTs = push(parseCursorTs(prevArt.ts));
          const pId = push(parseCursorUuid(prevArt.id));
          conds.push(`(${rankExpr}, coalesce(a.published_at, a.created_at), a.id) < (${pRank}::real, ${pTs}::timestamptz, ${pId}::uuid)`);
        }

        const pLimit = push(limit + 1);
        const { rows: aRows } = await client.query(
          `SELECT a.id, a.author_id, a.slug, a.title, a.summary, a.tags, a.cover_image_url,
                  a.reading_time_minutes, a.published_at, a.created_at,
                  ${rankExpr} AS rank
           FROM mf_community.article a
           WHERE ${conds.join(' AND ')}
           ORDER BY rank DESC, coalesce(a.published_at, a.created_at) DESC, a.id DESC
           LIMIT ${pLimit}`,
          vals,
        );
        const hasMoreArticles = aRows.length > limit;
        const sliced = aRows.slice(0, limit);
        if (hasMoreArticles && sliced.length > 0) {
          const last = sliced[sliced.length - 1];
          nextBuckets.articles = {
            rank: Number(last.rank ?? 0),
            ts: toIsoTs(last.published_at ?? last.created_at),
            id: last.id,
            done: false,
          };
        } else {
          nextBuckets.articles = { done: true };
        }
        const profMap = await loadProfilesMap(client, sliced.map(r => r.author_id));
        for (const r of sliced) {
          const hay = `${r.title ?? ''}\n${r.summary ?? ''}`;
          const fm = customFilters.length > 0 ? evaluateCustomFilters(hay, customFilters, 'search', Date.now(), { statusId: r.id }) : { action: 'none', matched: [] };
          if (fm.action === 'hide') continue;
          const prof = profMap.get(r.author_id);
          articles.push({
            id: r.id,
            authorId: r.author_id,
            authorHandle: prof?.handle ?? null,
            authorStageName: prof?.stage_name ?? null,
            slug: r.slug,
            title: r.title,
            summary: r.summary ?? '',
            tags: Array.isArray(r.tags) ? r.tags : [],
            coverImageUrl: r.cover_image_url ?? null,
            readingTimeMinutes: Number(r.reading_time_minutes ?? 1),
            publishedAt: r.published_at ?? r.created_at,
            rank: Number(r.rank ?? 0),
            ...(fm.action === 'warn' || fm.action === 'blur' ? { filterMatch: fm } : {}),
          });
        }
      }
    }

    // 4.3 Starter Packs
    if ((type === 'all' || type === 'packs') && !parsed.hasMedia && parsed.tags.length === 0) {
      const prevPacks = prevBuckets?.packs;
      if (prevPacks?.done === true) {
        nextBuckets.packs = { done: true };
      } else {
        const conds = [];
        const vals = [];
        const push = (v) => { vals.push(v); return `$${vals.length}`; };
        const pActor = push(actorId);
        conds.push(`(${pActor}::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(sp.creator_id, ${pActor}))`);
        if (fromAccountIds) {
          conds.push(`sp.creator_id = ANY(${push(fromAccountIds)}::uuid[])`);
        }
        if (parsed.since) {
          conds.push(`sp.created_at >= ${push(parsed.since)}::timestamptz`);
        }
        if (parsed.until) {
          conds.push(`sp.created_at <= ${push(parsed.until)}::timestamptz`);
        }
        if (parsed.freeText) {
          const pLike = push(`%${escapeLike(parsed.freeText)}%`);
          conds.push(`(sp.title ILIKE ${pLike} ESCAPE '\\' OR sp.description ILIKE ${pLike} ESCAPE '\\' OR sp.slug ILIKE ${pLike} ESCAPE '\\')`);
        }
        if (prevPacks) {
          const pTs = push(parseCursorTs(prevPacks.ts));
          const pId = push(parseCursorUuid(prevPacks.id));
          conds.push(`(sp.created_at, sp.id) < (${pTs}::timestamptz, ${pId}::uuid)`);
        }
        const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
        const pLimit = push(limit + 1);
        const { rows: spRows } = await client.query(
          `SELECT sp.*, psp.handle AS creator_handle, psp.stage_name AS creator_stage_name
           FROM mf_community.starter_pack sp
           JOIN mf_profile.public_search_profiles psp ON psp.account_id = sp.creator_id
           ${whereSql}
           ORDER BY sp.created_at DESC, sp.id DESC
           LIMIT ${pLimit}`,
          vals,
        );
        const hasMorePacks = spRows.length > limit;
        const sliced = spRows.slice(0, limit);
        if (hasMorePacks && sliced.length > 0) {
          const last = sliced[sliced.length - 1];
          nextBuckets.packs = {
            ts: toIsoTs(last.created_at),
            id: last.id,
            done: false,
          };
        } else {
          nextBuckets.packs = { done: true };
        }
        for (const r of sliced) {
          starterPacks.push(formatStarterPackSummary(r, {
            handle: r.creator_handle,
            stage_name: r.creator_stage_name,
          }));
        }
      }
    }

    // 4.4 Profiles
    if ((type === 'all' || type === 'profiles') && !parsed.hasMedia && parsed.tags.length === 0) {
      const prevProfiles = prevBuckets?.profiles;
      if (prevProfiles?.done === true) {
        nextBuckets.profiles = { done: true };
      } else {
        const conds = [];
        const vals = [];
        const push = (v) => { vals.push(v); return `$${vals.length}`; };
        const pActor = push(actorId);
        conds.push(`(${pActor}::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(account_id, ${pActor}))`);
        if (fromAccountIds) {
          conds.push(`account_id = ANY(${push(fromAccountIds)}::uuid[])`);
        }
        if (parsed.lang) {
          conds.push(`${push(parsed.lang)} = ANY(languages)`);
        }
        if (parsed.freeText) {
          const pLike = push(`%${escapeLike(parsed.freeText)}%`);
          conds.push(`(handle ILIKE ${pLike} ESCAPE '\\' OR stage_name ILIKE ${pLike} ESCAPE '\\' OR coalesce(bio, '') ILIKE ${pLike} ESCAPE '\\' OR coalesce(craft_label, '') ILIKE ${pLike} ESCAPE '\\')`);
        }
        if (prevProfiles) {
          const pCount = push(parseCursorCount(prevProfiles.count));
          if (typeof prevProfiles.handle !== 'string' || !prevProfiles.handle) {
            throw new DiscoveryValidationError(400, 'INVALID_CURSOR');
          }
          const pHandle = push(prevProfiles.handle);
          conds.push(`(cleared_portfolio_count < ${pCount}::int OR (cleared_portfolio_count = ${pCount}::int AND handle > ${pHandle}::text))`);
        }
        const pLimit = push(limit + 1);
        const { rows: prRows } = await client.query(
          `SELECT account_id, handle, stage_name, pronouns, bio, craft_id, department, craft_label, region, languages, cleared_portfolio_count
           FROM mf_profile.public_search_profiles
           WHERE ${conds.join(' AND ')}
           ORDER BY cleared_portfolio_count DESC, handle ASC
           LIMIT ${pLimit}`,
          vals,
        );
        const hasMoreProfiles = prRows.length > limit;
        const sliced = prRows.slice(0, limit);
        if (hasMoreProfiles && sliced.length > 0) {
          const last = sliced[sliced.length - 1];
          nextBuckets.profiles = {
            count: Number(last.cleared_portfolio_count ?? 0),
            handle: last.handle,
            done: false,
          };
        } else {
          nextBuckets.profiles = { done: true };
        }
        for (const r of sliced) {
          profiles.push({
            accountId: r.account_id,
            handle: r.handle,
            stageName: r.stage_name,
            pronouns: r.pronouns ?? null,
            bio: r.bio ?? '',
            craftId: r.craft_id,
            department: r.department,
            craftLabel: r.craft_label,
            region: r.region ?? null,
            languages: Array.isArray(r.languages) ? r.languages : [],
            clearedPortfolioCount: Number(r.cleared_portfolio_count ?? 0),
          });
        }
      }
    }

    // 4.5 Opportunities
    if ((type === 'all' || type === 'opportunities') && !fromAccountIds && !parsed.hasMedia && parsed.tags.length === 0) {
      const prevOpps = prevBuckets?.opportunities;
      if (prevOpps?.done === true) {
        nextBuckets.opportunities = { done: true };
      } else {
        const conds = [];
        const vals = [];
        const push = (v) => { vals.push(v); return `$${vals.length}`; };
        if (parsed.lang) {
          conds.push(`lower(language) = ${push(parsed.lang)}`);
        }
        if (parsed.since) {
          conds.push(`published_at >= ${push(parsed.since)}::timestamptz`);
        }
        if (parsed.until) {
          conds.push(`published_at <= ${push(parsed.until)}::timestamptz`);
        }
        if (parsed.freeText) {
          const pQ = push(parsed.freeText);
          const pLike = push(`%${escapeLike(parsed.freeText)}%`);
          conds.push(`(search_vector @@ pg_catalog.websearch_to_tsquery('simple'::regconfig, ${pQ}) OR title ILIKE ${pLike} ESCAPE '\\' OR duties ILIKE ${pLike} ESCAPE '\\')`);
        }
        if (prevOpps) {
          const pTs = push(parseCursorTs(prevOpps.ts));
          const pId = push(parseCursorUuid(prevOpps.id));
          conds.push(`(coalesce(published_at, 'epoch'::timestamptz), id) < (${pTs}::timestamptz, ${pId}::uuid)`);
        }
        const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
        const pLimit = push(limit + 1);
        const { rows: oRows } = await client.query(
          `SELECT id, project_id, project_title, department, craft_id, craft_label, title, duties, language, region, pay_status, published_at
           FROM mf_opportunities.public_search_opportunities
           ${whereSql}
           ORDER BY coalesce(published_at, 'epoch'::timestamptz) DESC, id DESC
           LIMIT ${pLimit}`,
          vals,
        );
        const hasMoreOpps = oRows.length > limit;
        const sliced = oRows.slice(0, limit);
        if (hasMoreOpps && sliced.length > 0) {
          const last = sliced[sliced.length - 1];
          nextBuckets.opportunities = {
            ts: toIsoTs(last.published_at ?? '1970-01-01T00:00:00.000Z'),
            id: last.id,
            done: false,
          };
        } else {
          nextBuckets.opportunities = { done: true };
        }
        for (const r of sliced) {
          opportunities.push({
            id: r.id,
            projectId: r.project_id,
            projectTitle: r.project_title,
            department: r.department,
            craftId: r.craft_id,
            craftLabel: r.craft_label,
            title: r.title,
            duties: r.duties,
            language: r.language,
            region: r.region,
            payStatus: r.pay_status,
            publishedAt: r.published_at,
          });
        }
      }
    }

    const anyMore = Object.values(nextBuckets).some(b => b && b.done === false);
    const nextCursor = anyMore
      ? encodeDiscoveryKeysetCursor({
          payload: {
            v: 2,
            buckets: nextBuckets,
          },
          scopeKey,
          filterKey,
        })
      : null;

    return [200, {
      query: rawQ,
      operators: parsed.operators,
      type,
      posts,
      articles,
      starterPacks,
      profiles,
      opportunities,
      nextCursor,
    }];
  }

  if (route === 'trends' && method === 'GET') {
    const rawWindow = params.get('windowHours');
    const windowHours = rawWindow !== null ? parseStrictPositiveInt(rawWindow, 'INVALID_WINDOW_HOURS') : 168;
    if (windowHours > 720) throw new DiscoveryValidationError(400, 'INVALID_WINDOW_HOURS');

    const rawLimit = params.get('limit');
    const limit = rawLimit !== null ? parseStrictPositiveInt(rawLimit, 'INVALID_LIMIT') : 10;
    if (limit > 25) throw new DiscoveryValidationError(400, 'INVALID_LIMIT');

    const { rows } = await client.query(
      `WITH post_tags AS (
         SELECT fp.author_id,
                pg_catalog.lower(t.tag) AS tag
         FROM mf_community.feed_post fp
         CROSS JOIN LATERAL (
           SELECT DISTINCT val AS tag
           FROM pg_catalog.unnest(coalesce(fp.hashtags, ARRAY[]::text[]) || coalesce(fp.tags, ARRAY[]::text[])) AS val
           WHERE pg_catalog.btrim(val) <> ''
         ) t
         WHERE fp.visibility = 'PUBLIC'
           AND fp.deleted_at IS NULL
           AND fp.moderation_state = 'VISIBLE'
           AND fp.created_at >= pg_catalog.clock_timestamp() - ($1::integer * interval '1 hour')
           AND EXISTS (SELECT 1 FROM mf_profile.public_search_profiles psp WHERE psp.account_id = fp.author_id)
           AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(fp.author_id, $2))
           AND ($2::uuid IS NULL OR NOT EXISTS (
             SELECT 1 FROM mf_governance.thread_mute tm
             WHERE tm.account_id = $2::uuid
               AND tm.root_post_id = coalesce(fp.root_post_id, fp.id)
           ))
           AND ($2::uuid IS NULL OR NOT EXISTS (
             SELECT 1 FROM mf_governance.custom_filter cf
             WHERE cf.account_id = $2::uuid
               AND cf.action = 'hide'
               AND (cf.expires_at IS NULL OR cf.expires_at > pg_catalog.clock_timestamp())
               AND 'feed' = ANY(cf.contexts)
               AND pg_catalog.strpos(
                 pg_catalog.lower(coalesce(fp.title, '') || E'\n' || coalesce(fp.body, '') || E'\n' || coalesce(fp.content_warning, '')),
                 pg_catalog.lower(cf.phrase)
               ) > 0
           ))
       ),
       article_tags AS (
         SELECT a.author_id,
                pg_catalog.lower(t.tag) AS tag
         FROM mf_community.article a
         CROSS JOIN LATERAL (
           SELECT DISTINCT val AS tag
           FROM pg_catalog.unnest(coalesce(a.tags, ARRAY[]::text[])) AS val
           WHERE pg_catalog.btrim(val) <> ''
         ) t
         WHERE a.status = 'PUBLISHED'
           AND coalesce(a.published_at, a.created_at) >= pg_catalog.clock_timestamp() - ($1::integer * interval '1 hour')
           AND EXISTS (SELECT 1 FROM mf_profile.public_search_profiles psp WHERE psp.account_id = a.author_id)
           AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(a.author_id, $2))
           AND ($2::uuid IS NULL OR NOT EXISTS (
             SELECT 1 FROM mf_governance.custom_filter cf
             WHERE cf.account_id = $2::uuid
               AND cf.action = 'hide'
               AND (cf.expires_at IS NULL OR cf.expires_at > pg_catalog.clock_timestamp())
               AND 'feed' = ANY(cf.contexts)
               AND pg_catalog.strpos(
                 pg_catalog.lower(coalesce(a.title, '') || E'\n' || coalesce(a.summary, '')),
                 pg_catalog.lower(cf.phrase)
               ) > 0
           ))
       ),
       combined AS (
         SELECT author_id, tag FROM post_tags
         UNION ALL
         SELECT author_id, tag FROM article_tags
       )
       SELECT tag,
              count(DISTINCT author_id)::int AS distinct_authors,
              count(*)::int AS item_count
       FROM combined
       GROUP BY tag
       ORDER BY distinct_authors DESC, item_count DESC, tag ASC
       LIMIT $3`,
      [windowHours, actorId, limit],
    );

    return [200, {
      windowHours,
      trends: rows.map(r => ({
        tag: r.tag,
        distinctAuthors: Number(r.distinct_authors ?? 0),
        itemCount: Number(r.item_count ?? 0),
      })),
    }];
  }

  // ============================================================================
  // 5. SafeLink & Short Links
  // ============================================================================
  if (route === 'safelink/check' && (method === 'GET' || method === 'POST')) {
    const rawUrl = method === 'GET' ? (params.get('u') ?? params.get('url') ?? '') : (body.url ?? '');
    const cleanUrl = stripBidiChars(String(rawUrl || '')).trim();
    const inspection = inspectDiscoverySafeLink(cleanUrl);
    if (!inspection.allowed || !inspection.url) {
      return [200, {
        url: cleanUrl,
        allowed: false,
        action: 'block',
        riskLevel: 'BLOCKED',
        reasons: inspection.reasons,
      }];
    }

    const { rows: [evalRow] } = await client.query(
      'SELECT mf_platform.evaluate_safelink($1) AS res',
      [inspection.url],
    );
    const evalRes = evalRow?.res ?? { action: 'none', matchedPattern: null, reason: '' };
    const ruleAction = String(evalRes.action || 'none');

    let allowed = true;
    let riskLevel = inspection.risk;
    const reasons = [...inspection.reasons];

    if (ruleAction === 'block') {
      allowed = false;
      riskLevel = 'BLOCKED';
      reasons.push('SAFELINK_RULE_BLOCK');
    } else if (ruleAction === 'warn') {
      riskLevel = 'WARN';
      reasons.push('SAFELINK_RULE_WARN');
    } else if (ruleAction === 'whitelist' || ruleAction === 'allow') {
      if (riskLevel === 'WARN' && ruleAction === 'whitelist') {
        riskLevel = 'SAFE';
      }
    }

    return [200, {
      url: inspection.url,
      allowed,
      action: ruleAction,
      riskLevel,
      reasons,
      ...(evalRes.reason ? { reason: evalRes.reason } : {}),
    }];
  }

  if (route === 'safelink/rules' && method === 'GET') {
    await requireGovernanceMfa(client, actorId, bearerHash);
    const { rows: rules } = await client.query(
      `SELECT id, event_type AS "eventType", url, pattern, action, reason, created_by AS "createdBy", created_at AS "createdAt"
       FROM mf_platform.safelink_rule
       ORDER BY id DESC
       LIMIT 200`,
    );
    const { rows: [cursorRow] } = await client.query(
      'SELECT cursor, updated_at AS "updatedAt" FROM mf_platform.safelink_cursor WHERE id = 1',
    );
    return [200, {
      rules,
      cursor: cursorRow?.cursor ?? '0',
      cursorUpdatedAt: cursorRow?.updatedAt ?? null,
    }];
  }

  if (route === 'safelink/rules' && method === 'POST') {
    await requireGovernanceMfa(client, actorId, bearerHash);
    const v = validateSafeLinkRuleInput(body);
    const { rows: [row] } = await client.query(
      'SELECT mf_platform.manage_safelink_rule($1::bytea, $2::jsonb) AS rule',
      [bearerHash, JSON.stringify(v)],
    );
    return [201, { rule: row?.rule }];
  }

  if (route === 'links/create' && method === 'POST') {
    if (!actorId) throw new DiscoveryValidationError(401, 'UNAUTHORIZED');
    const v = validateShortLinkInput(body);

    const { rows: [evalRow] } = await client.query(
      'SELECT mf_platform.evaluate_safelink($1) AS res',
      [v.targetUrl],
    );
    const evalRes = evalRow?.res ?? { action: 'none' };
    if (evalRes.action === 'block') {
      throw new DiscoveryValidationError(400, 'SAFELINK_URL_BLOCKED', {
        reasons: ['SAFELINK_RULE_BLOCK'],
      });
    }

    const riskLevel = (v.inspection.risk === 'WARN' || evalRes.action === 'warn') ? 'WARN' : 'SAFE';

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_platform.short_link (slug, target_url, risk_level, created_by, target_type, target_ref_id, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING slug, target_url AS "targetUrl", risk_level AS "riskLevel", target_type AS "targetType",
                 target_ref_id AS "targetRefId", click_count AS "clickCount", expires_at AS "expiresAt", created_at AS "createdAt"`,
      [v.slug, v.targetUrl, riskLevel, actorId, v.targetType, v.targetRefId, v.expiresAt],
    );

    return [201, {
      link: {
        ...created,
        clickCount: Number(created.clickCount ?? 0),
        path: `/l/${created.slug}`,
      },
    }];
  }

  if (route === 'links/resolve' && method === 'GET') {
    const slug = stripBidiChars(params.get('slug') ?? '').trim();
    if (!slug) throw new DiscoveryValidationError(400, 'INVALID_SLUG');

    const { rows: [row] } = await client.query(
      'SELECT mf_platform.resolve_short_link($1) AS res',
      [slug],
    );
    const res = row?.res;
    if (!res?.found) {
      throw new DiscoveryValidationError(404, 'SHORT_LINK_NOT_FOUND');
    }

    const inspection = inspectDiscoverySafeLink(res.targetUrl);
    const reasons = [...(inspection.reasons || [])];
    if (res.ruleAction === 'block') reasons.push('SAFELINK_RULE_BLOCK');
    else if (res.ruleAction === 'warn') reasons.push('SAFELINK_RULE_WARN');

    let effectiveRisk = inspection.risk;
    if (!inspection.allowed || res.ruleAction === 'block') {
      effectiveRisk = 'BLOCKED';
    } else if (res.ruleAction === 'whitelist') {
      effectiveRisk = 'SAFE';
    } else if (res.ruleAction === 'warn' || res.riskLevel === 'WARN' || inspection.risk === 'WARN') {
      effectiveRisk = 'WARN';
    }

    return [200, {
      slug: res.slug,
      targetUrl: res.targetUrl,
      targetType: res.targetType,
      targetRefId: res.targetRefId ?? null,
      riskLevel: effectiveRisk === 'BLOCKED' ? 'BLOCKED' : (effectiveRisk === 'WARN' ? 'WARN' : res.riskLevel),
      ruleAction: res.ruleAction,
      ruleReason: res.ruleReason || null,
      effectiveRisk,
      reasons,
    }];
  }

  // ============================================================================
  // 6. Dynamic OG PNG Cards & Sensitivity Labels
  // ============================================================================
  if (route === 'og-card' && method === 'GET') {
    const kind = String(params.get('kind') ?? 'starter_pack').trim().toLowerCase();
    const rawId = params.get('id');
    const rawSlug = params.get('slug');
    const rawOwner = params.get('ownerHandle') ?? params.get('authorHandle');
    const ownerHandle = rawOwner ? stripBidiChars(rawOwner).trim().replace(/^@+/, '').toLowerCase() : null;

    let cardInput = null;

    if (kind === 'starter_pack') {
      if (!rawId && !rawSlug) throw new DiscoveryValidationError(400, 'OG_TARGET_REQUIRED');
      const { rows: [sp] } = rawId
        ? await client.query(
            `SELECT sp.*
             FROM mf_community.starter_pack sp
             JOIN mf_profile.public_search_profiles psp ON psp.account_id = sp.creator_id
             WHERE sp.id = $1
               AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(sp.creator_id, $2))`,
            [asUuid(rawId, 'pack_id'), actorId],
          )
        : await client.query(
            `SELECT sp.*
             FROM mf_community.starter_pack sp
             JOIN mf_profile.public_search_profiles psp ON psp.account_id = sp.creator_id
             WHERE sp.slug = $1
               AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(sp.creator_id, $2))`,
            [stripBidiChars(rawSlug).trim().toLowerCase(), actorId],
          );
      if (!sp) throw new DiscoveryValidationError(404, 'STARTER_PACK_NOT_FOUND');

      const memberIds = Array.isArray(sp.member_account_ids) ? sp.member_account_ids : [];
      const accountIds = [sp.creator_id, ...memberIds].slice(0, 7);
      const profMap = await loadProfilesMap(client, accountIds);
      const avatars = [];
      for (const acctId of accountIds) {
        const prof = profMap.get(acctId);
        const hidden = await isAvatarHiddenForOg(client, acctId, actorId);
        avatars.push({
          handle: prof?.handle ?? '',
          displayName: prof?.stage_name ?? prof?.handle ?? '',
          sensitive: hidden,
        });
      }
      cardInput = {
        kind: 'starter_pack',
        title: sp.title,
        subtitle: sp.description || '',
        meta: `${memberIds.length} creators`,
        avatars,
      };
    } else if (kind === 'collection') {
      if (!rawId && !rawSlug) throw new DiscoveryValidationError(400, 'OG_TARGET_REQUIRED');
      const colId = rawId ? asUuid(rawId, 'collection_id') : null;
      const slug = rawSlug ? stripBidiChars(rawSlug).trim().toLowerCase() : null;
      const { rows: [cc] } = await client.query(
        'SELECT * FROM mf_community.get_curated_collection_by_id_or_slug($1::uuid, $2::text, $3::text)',
        [colId, ownerHandle, slug],
      );
      if (!cc) throw new DiscoveryValidationError(404, 'COLLECTION_NOT_FOUND');
      const profMap = await loadProfilesMap(client, [cc.owner_id]);
      const prof = profMap.get(cc.owner_id);
      if (!prof) throw new DiscoveryValidationError(404, 'COLLECTION_NOT_FOUND');
      const hidden = await isAvatarHiddenForOg(client, cc.owner_id, actorId);
      const count = Array.isArray(cc.items_json) && cc.items_json.length > 0
        ? cc.items_json.length
        : (Array.isArray(cc.item_ids) ? cc.item_ids.length : 0);
      cardInput = {
        kind: 'collection',
        title: cc.title,
        subtitle: cc.description || '',
        meta: `${count} items`,
        avatars: [{
          handle: prof?.handle ?? '',
          displayName: prof?.stage_name ?? prof?.handle ?? '',
          sensitive: hidden,
        }],
      };
    } else if (kind === 'article') {
      if (!rawId && !rawSlug) throw new DiscoveryValidationError(400, 'OG_TARGET_REQUIRED');
      let art = null;
      if (rawId) {
        const { rows: [a] } = await client.query(
          `SELECT * FROM mf_community.article
           WHERE id = $1
             AND (
               status IN ('PUBLISHED', 'UNLISTED')
               OR author_id = $2
               OR mf_community.is_accepted_coauthor(id, $2)
             )
             AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(author_id, $2))`,
          [asUuid(rawId, 'article_id'), actorId],
        );
        art = a ?? null;
      } else {
        const { rows: [a] } = await client.query(
          'SELECT * FROM mf_community.get_unlisted_article_by_slug($1, $2)',
          [stripBidiChars(rawSlug).trim().toLowerCase(), ownerHandle],
        );
        art = a ?? null;
      }
      if (!art) throw new DiscoveryValidationError(404, 'ARTICLE_NOT_FOUND');
      const profMap = await loadProfilesMap(client, [art.author_id]);
      const prof = profMap.get(art.author_id);
      if (!prof) throw new DiscoveryValidationError(404, 'ARTICLE_NOT_FOUND');
      const hidden = await isAvatarHiddenForOg(client, art.author_id, actorId);
      cardInput = {
        kind: 'article',
        title: art.title,
        subtitle: art.summary || '',
        meta: `${art.reading_time_minutes ?? 1} min read`,
        avatars: [{
          handle: prof?.handle ?? '',
          displayName: prof?.stage_name ?? prof?.handle ?? '',
          sensitive: hidden,
        }],
      };
    } else if (kind === 'post') {
      const postId = asUuid(rawId, 'post_id');
      const { rows: [fp] } = await client.query(
        `SELECT * FROM mf_community.feed_post
         WHERE id = $1
           AND deleted_at IS NULL
           AND moderation_state = 'VISIBLE'
           AND mf_community.is_feed_post_visible(id, $2)`,
        [postId, actorId],
      );
      if (!fp) throw new DiscoveryValidationError(404, 'POST_NOT_FOUND');
      const profMap = await loadProfilesMap(client, [fp.author_id]);
      const prof = profMap.get(fp.author_id);
      if (!prof) throw new DiscoveryValidationError(404, 'POST_NOT_FOUND');
      const hidden = await isAvatarHiddenForOg(client, fp.author_id, actorId);
      cardInput = {
        kind: 'post',
        title: fp.title || (prof?.stage_name ? `${prof.stage_name} on MAN-FUND` : 'MAN-FUND Post'),
        subtitle: fp.body || '',
        meta: prof?.handle ? `@${prof.handle}` : '',
        avatars: [{
          handle: prof?.handle ?? '',
          displayName: prof?.stage_name ?? prof?.handle ?? '',
          sensitive: hidden,
        }],
      };
    } else if (kind === 'profile') {
      if (!rawId && !rawSlug) throw new DiscoveryValidationError(400, 'OG_TARGET_REQUIRED');
      const { rows: [prof] } = rawId
        ? await client.query(
            `SELECT * FROM mf_profile.public_search_profiles
             WHERE account_id = $1
               AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(account_id, $2))`,
            [asUuid(rawId, 'account_id'), actorId],
          )
        : await client.query(
            `SELECT * FROM mf_profile.public_search_profiles
             WHERE lower(handle) = $1
               AND ($2::uuid IS NULL OR NOT mf_community.is_author_blocked_for_viewer(account_id, $2))`,
            [stripBidiChars(rawSlug).trim().replace(/^@+/, '').toLowerCase(), actorId],
          );
      if (!prof) throw new DiscoveryValidationError(404, 'PROFILE_NOT_FOUND');
      const hidden = await isAvatarHiddenForOg(client, prof.account_id, actorId);
      cardInput = {
        kind: 'profile',
        title: prof.stage_name || `@${prof.handle}`,
        subtitle: prof.bio || prof.craft_label || '',
        meta: `@${prof.handle}`,
        avatars: [{
          handle: prof.handle,
          displayName: prof.stage_name || prof.handle,
          sensitive: hidden,
        }],
      };
    } else {
      throw new DiscoveryValidationError(400, 'INVALID_OG_KIND');
    }

    const rendered = await renderOgCardPng(cardInput);
    return [200, rendered.png, {
      'content-type': 'image/png',
      'x-mf-hidden-avatars': String(rendered.hiddenAvatarCount),
    }];
  }

  if (route === 'og-card/self-sensitivity' && method === 'POST') {
    if (!actorId) throw new DiscoveryValidationError(401, 'UNAUTHORIZED');
    if (typeof body.sensitive !== 'boolean') {
      throw new DiscoveryValidationError(400, 'INVALID_SENSITIVE_FLAG');
    }
    const { rows: [row] } = await client.query(
      'SELECT mf_governance.set_self_sensitive_avatar($1::boolean) AS res',
      [body.sensitive],
    );
    return [200, row?.res ?? { accountId: actorId, sensitive: body.sensitive, governanceLocked: false }];
  }

  if (route === 'og-card/labels' && method === 'POST') {
    await requireGovernanceMfa(client, actorId, bearerHash);
    const v = validateAccountLabelInput(body);
    const { rows: [row] } = await client.query(
      'SELECT mf_governance.manage_account_label($1::bytea, $2::text, $3::jsonb) AS res',
      [bearerHash, v.op, JSON.stringify({ accountId: v.accountId, labelVal: v.labelVal, reason: v.reason })],
    );
    return [200, row?.res];
  }

  // ============================================================================
  // 7. oEmbed 1.0 (Strictly PUBLIC / PUBLISHED — Ignores Session Cookies)
  // ============================================================================
  if (route === 'oembed' && method === 'GET') {
    const rawFormat = params.get('format');
    if (rawFormat && rawFormat.trim().toLowerCase() !== 'json') {
      throw new DiscoveryValidationError(501, 'OEMBED_FORMAT_NOT_SUPPORTED');
    }
    const rawUrl = params.get('url');
    const target = parseOembedTargetUrl(rawUrl, origin);
    const maxWidth = params.get('maxwidth') ?? params.get('maxWidth');

    let item = null;
    if (target.kind === 'post') {
      const { rows: [fp] } = await client.query(
        `SELECT fp.id, fp.author_id, fp.title, fp.body
         FROM mf_community.feed_post fp
         JOIN mf_profile.public_search_profiles psp ON psp.account_id = fp.author_id
         WHERE fp.id = $1
           AND fp.visibility = 'PUBLIC'
           AND fp.moderation_state = 'VISIBLE'
           AND fp.deleted_at IS NULL`,
        [target.id],
      );
      if (!fp) throw new DiscoveryValidationError(404, 'OEMBED_TARGET_NOT_FOUND');
      const profMap = await loadProfilesMap(client, [fp.author_id]);
      const prof = profMap.get(fp.author_id);
      item = {
        id: fp.id,
        title: fp.title || String(fp.body || '').slice(0, 80) || 'MAN-FUND Post',
        authorHandle: prof?.handle ?? null,
        authorStageName: prof?.stage_name ?? null,
      };
    } else if (target.kind === 'article') {
      const { rows: [art] } = target.authorHandle
        ? await client.query(
            `SELECT a.id, a.author_id, a.slug, a.title, a.summary
             FROM mf_community.article a
             JOIN mf_profile.public_search_profiles psp ON psp.account_id = a.author_id
             WHERE a.slug = $1 AND a.status = 'PUBLISHED' AND lower(psp.handle) = $2
             LIMIT 1`,
            [target.slug, target.authorHandle],
          )
        : await client.query(
            `SELECT a.id, a.author_id, a.slug, a.title, a.summary
             FROM mf_community.article a
             JOIN mf_profile.public_search_profiles psp ON psp.account_id = a.author_id
             WHERE a.slug = $1 AND a.status = 'PUBLISHED'
             ORDER BY a.published_at DESC NULLS LAST, a.created_at DESC
             LIMIT 1`,
            [target.slug],
          );
      if (!art) throw new DiscoveryValidationError(404, 'OEMBED_TARGET_NOT_FOUND');
      const profMap = await loadProfilesMap(client, [art.author_id]);
      const prof = profMap.get(art.author_id);
      item = {
        id: art.id,
        slug: art.slug,
        title: art.title,
        summary: art.summary ?? '',
        authorHandle: prof?.handle ?? null,
        authorStageName: prof?.stage_name ?? null,
      };
    } else if (target.kind === 'starter_pack') {
      const { rows: [sp] } = await client.query(
        `SELECT sp.id, sp.creator_id, sp.slug, sp.title, sp.description
         FROM mf_community.starter_pack sp
         JOIN mf_profile.public_search_profiles psp ON psp.account_id = sp.creator_id
         WHERE sp.slug = $1`,
        [target.slug],
      );
      if (!sp) throw new DiscoveryValidationError(404, 'OEMBED_TARGET_NOT_FOUND');
      const profMap = await loadProfilesMap(client, [sp.creator_id]);
      const prof = profMap.get(sp.creator_id);
      item = {
        id: sp.id,
        slug: sp.slug,
        title: sp.title,
        description: sp.description ?? '',
        authorHandle: prof?.handle ?? null,
        authorStageName: prof?.stage_name ?? null,
      };
    } else if (target.kind === 'collection') {
      const { rows: [cc] } = target.id
        ? await client.query(
            `SELECT cc.id, cc.owner_id, cc.slug, cc.title, cc.description
             FROM mf_community.curated_collection cc
             JOIN mf_profile.public_search_profiles psp ON psp.account_id = cc.owner_id
             WHERE cc.id = $1 AND cc.visibility = 'public'`,
            [target.id],
          )
        : await client.query(
            `SELECT cc.id, cc.owner_id, cc.slug, cc.title, cc.description
             FROM mf_community.curated_collection cc
             JOIN mf_profile.public_search_profiles psp ON psp.account_id = cc.owner_id
             WHERE cc.slug = $1
               AND cc.visibility = 'public'
               AND ($2::text IS NULL OR lower(psp.handle) = $2)
             ORDER BY cc.created_at DESC
             LIMIT 1`,
            [target.slug, target.ownerHandle ?? null],
          );
      if (!cc) throw new DiscoveryValidationError(404, 'OEMBED_TARGET_NOT_FOUND');
      const profMap = await loadProfilesMap(client, [cc.owner_id]);
      const prof = profMap.get(cc.owner_id);
      item = {
        id: cc.id,
        slug: cc.slug ?? null,
        title: cc.title,
        description: cc.description ?? '',
        authorHandle: prof?.handle ?? null,
        authorStageName: prof?.stage_name ?? null,
      };
    }

    return [200, buildOembedPayload({ target, item, origin, maxWidth })];
  }

  return [404, { error: 'NOT_FOUND' }];
}
