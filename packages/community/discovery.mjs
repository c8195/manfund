import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  encodeSearchCursor,
  decodeSearchCursor,
} from '../opportunities/search.mjs';
import { slugifyTitle, stripBidiChars } from '../platform/markdown-safe.mjs';
import { HIDE_AVATAR_LABELS } from '../platform/og-card.mjs';
import {
  escapeXml,
  escapeXmlAttribute,
  inspectDiscoverySafeLink,
} from '../platform/safelink.mjs';
import { resolvePublicWebOrigin } from './articles.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STARTER_PACK_SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,64}$/;
const COLLECTION_SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,80}$/;
const FEED_SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,64}$/;
const SHORT_LINK_SLUG_RE = /^[A-Za-z0-9_-]{4,32}$/;
const TAG_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const LANG_RE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i;
const PG_INT32_MAX = 2147483647;

export const M6_DISCOVERY_ROUTES = new Set([
  'openapi.json',
  'starter-packs',
  'starter-packs/detail',
  'starter-packs/qr',
  'starter-packs/upsert',
  'starter-packs/delete',
  'starter-packs/bulk-follow',
  'collections',
  'collections/detail',
  'collections/upsert',
  'collections/items',
  'collections/delete',
  'feeds/configs',
  'feeds/configs/upsert',
  'feeds/configs/delete',
  'feeds/run',
  'search',
  'trends',
  'safelink/check',
  'safelink/rules',
  'links/create',
  'links/resolve',
  'og-card',
  'og-card/self-sensitivity',
  'og-card/labels',
  'oembed',
  '.well-known/apple-app-site-association',
  '.well-known/assetlinks.json',
  '.well-known/atproto-did',
]);

export const VALID_COLLECTION_VISIBILITIES = new Set(['public', 'unlisted', 'private']);
export const VALID_COLLECTION_ITEM_KINDS = new Set(['mixed', 'post', 'article', 'opportunity', 'profile']);
export const VALID_TARGETING_BUCKETS = new Set([
  'all',
  'feed_new_user',
  'feed_casual_user',
  'feed_active_user',
  'feed_power_user',
  'digest',
]);
export const VALID_SHORT_LINK_TYPES = new Set(['external', 'starter_pack', 'collection', 'post', 'article']);
export const VALID_SAFELINK_EVENT_TYPES = new Set(['addRule', 'removeRule']);
export const VALID_SAFELINK_PATTERNS = new Set(['domain', 'url', 'subdomain']);
export const VALID_SAFELINK_ACTIONS = new Set(['allow', 'warn', 'block', 'whitelist']);
export const VALID_OG_KINDS = new Set(['starter_pack', 'collection', 'article', 'post', 'profile']);
export const VALID_SEARCH_TYPES = new Set(['all', 'posts', 'articles', 'packs', 'profiles', 'opportunities']);

export class DiscoveryValidationError extends Error {
  constructor(status, code, extra = undefined) {
    super(code);
    this.name = 'DiscoveryValidationError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function asUuid(val, field = 'ID') {
  if (typeof val !== 'string' || !UUID_RE.test(val.trim())) {
    throw new DiscoveryValidationError(400, `INVALID_${field.toUpperCase()}`);
  }
  return val.trim();
}

export function asOptionalUuid(val, field = 'ID') {
  if (val === undefined || val === null || val === '') return null;
  return asUuid(val, field);
}

export function isUuid(val) {
  return typeof val === 'string' && UUID_RE.test(val.trim());
}

export function parseStrictPositiveInt(val, errorCode = 'INVALID_INTEGER') {
  let parsed;
  if (typeof val === 'number') {
    if (!Number.isSafeInteger(val)) throw new DiscoveryValidationError(400, errorCode);
    parsed = val;
  } else if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!/^\d+$/.test(trimmed)) throw new DiscoveryValidationError(400, errorCode);
    parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed)) throw new DiscoveryValidationError(400, errorCode);
  } else {
    throw new DiscoveryValidationError(400, errorCode);
  }
  if (parsed < 1 || parsed > PG_INT32_MAX) {
    throw new DiscoveryValidationError(400, errorCode);
  }
  return parsed;
}

function parseBoundedWeight(val, defaultVal, errorCode) {
  if (val === undefined || val === null || val === '') return defaultVal;
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n) || n < 0 || n > 10) {
    throw new DiscoveryValidationError(400, errorCode);
  }
  return Math.round(n * 1000) / 1000;
}

function normalizeTagList(rawTags, maxCount, errorCode) {
  if (rawTags === undefined || rawTags === null) return [];
  if (!Array.isArray(rawTags)) {
    throw new DiscoveryValidationError(400, errorCode);
  }
  const seen = new Set();
  const out = [];
  for (const raw of rawTags) {
    if (typeof raw !== 'string' && typeof raw !== 'number') {
      throw new DiscoveryValidationError(400, errorCode);
    }
    const clean = stripBidiChars(String(raw)).trim().replace(/^#+/, '').toLowerCase();
    if (!clean) continue;
    if (!TAG_RE.test(clean)) {
      throw new DiscoveryValidationError(400, errorCode);
    }
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length > maxCount) {
        throw new DiscoveryValidationError(400, errorCode);
      }
    }
  }
  return out;
}

function normalizeLanguageList(rawLangs) {
  if (rawLangs === undefined || rawLangs === null) return [];
  if (!Array.isArray(rawLangs)) {
    throw new DiscoveryValidationError(400, 'INVALID_LANGUAGES');
  }
  const seen = new Set();
  const out = [];
  for (const raw of rawLangs) {
    if (typeof raw !== 'string') {
      throw new DiscoveryValidationError(400, 'INVALID_LANGUAGES');
    }
    const clean = stripBidiChars(raw).trim().toLowerCase();
    if (!clean) continue;
    if (!LANG_RE.test(clean)) {
      throw new DiscoveryValidationError(400, 'INVALID_LANGUAGES');
    }
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length > 10) {
        throw new DiscoveryValidationError(400, 'INVALID_LANGUAGES');
      }
    }
  }
  return out;
}

export function validateStarterPackInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new DiscoveryValidationError(400, 'INVALID_REQUEST');
  }
  const packId = asOptionalUuid(input.packId ?? input.id, 'pack_id');

  if (typeof input.title !== 'string') {
    throw new DiscoveryValidationError(400, 'INVALID_TITLE');
  }
  const title = stripBidiChars(input.title).trim();
  if (title.length < 3 || title.length > 120) {
    throw new DiscoveryValidationError(400, 'INVALID_TITLE');
  }

  let slug;
  if (input.slug !== undefined && input.slug !== null && String(input.slug).trim() !== '') {
    if (typeof input.slug !== 'string') {
      throw new DiscoveryValidationError(400, 'INVALID_SLUG');
    }
    slug = stripBidiChars(input.slug).trim().toLowerCase();
  } else {
    const suffix = input.slugSuffix ? String(input.slugSuffix) : randomBytes(3).toString('hex');
    slug = slugifyTitle(title, { uniqueSuffix: suffix, maxLength: 64 });
  }
  if (!STARTER_PACK_SLUG_RE.test(slug)) {
    throw new DiscoveryValidationError(400, 'INVALID_SLUG');
  }

  if (input.description !== undefined && input.description !== null && typeof input.description !== 'string') {
    throw new DiscoveryValidationError(400, 'INVALID_DESCRIPTION');
  }
  const description = stripBidiChars(input.description ?? '').trim();
  if (description.length > 500) {
    throw new DiscoveryValidationError(400, 'INVALID_DESCRIPTION');
  }

  const memberHandles = [];
  const seenHandles = new Set();
  if (input.memberHandles !== undefined && input.memberHandles !== null) {
    if (!Array.isArray(input.memberHandles)) {
      throw new DiscoveryValidationError(400, 'INVALID_MEMBER_HANDLES');
    }
    for (const rawH of input.memberHandles) {
      if (typeof rawH !== 'string') {
        throw new DiscoveryValidationError(400, 'INVALID_MEMBER_HANDLES');
      }
      const handle = stripBidiChars(rawH).trim().replace(/^@+/, '').toLowerCase();
      if (!handle) continue;
      if (handle.length < 2 || handle.length > 64) {
        throw new DiscoveryValidationError(400, 'INVALID_MEMBER_HANDLES');
      }
      if (!seenHandles.has(handle)) {
        seenHandles.add(handle);
        memberHandles.push(handle);
      }
    }
  }

  const memberAccountIds = [];
  const seenIds = new Set();
  if (input.memberAccountIds !== undefined && input.memberAccountIds !== null) {
    if (!Array.isArray(input.memberAccountIds)) {
      throw new DiscoveryValidationError(400, 'INVALID_MEMBER_IDS');
    }
    for (const rawId of input.memberAccountIds) {
      const id = asUuid(rawId, 'member_id');
      if (!seenIds.has(id)) {
        seenIds.add(id);
        memberAccountIds.push(id);
      }
    }
  }

  if (memberHandles.length + memberAccountIds.length > 50) {
    throw new DiscoveryValidationError(400, 'TOO_MANY_MEMBERS');
  }

  const feedIds = [];
  const seenFeeds = new Set();
  if (input.feedIds !== undefined && input.feedIds !== null) {
    if (!Array.isArray(input.feedIds)) {
      throw new DiscoveryValidationError(400, 'INVALID_FEED_IDS');
    }
    for (const rawFeedId of input.feedIds) {
      const fid = asUuid(rawFeedId, 'feed_id');
      if (!seenFeeds.has(fid)) {
        seenFeeds.add(fid);
        feedIds.push(fid);
      }
    }
    if (feedIds.length > 5) {
      throw new DiscoveryValidationError(400, 'TOO_MANY_FEEDS');
    }
  }

  return {
    packId,
    slug,
    title,
    description,
    memberHandles,
    memberAccountIds,
    feedIds,
  };
}

export function normalizeCollectionItemDraft(rawItem, defaultKind = 'mixed') {
  if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
    throw new DiscoveryValidationError(400, 'INVALID_COLLECTION_ITEM');
  }
  const fallbackType = defaultKind === 'mixed' ? 'post' : defaultKind;
  const type = String(rawItem.type ?? rawItem.itemType ?? fallbackType).trim().toLowerCase();
  if (!['post', 'article', 'opportunity', 'profile'].includes(type)) {
    throw new DiscoveryValidationError(400, 'INVALID_COLLECTION_ITEM_TYPE');
  }
  const id = asOptionalUuid(rawItem.id ?? rawItem.itemId, 'item_id');
  const slug = rawItem.slug !== undefined && rawItem.slug !== null && String(rawItem.slug).trim() !== ''
    ? stripBidiChars(String(rawItem.slug)).trim().toLowerCase()
    : null;
  const handle = rawItem.handle !== undefined && rawItem.handle !== null && String(rawItem.handle).trim() !== ''
    ? stripBidiChars(String(rawItem.handle)).trim().replace(/^@+/, '').toLowerCase()
    : null;
  if (!id && !slug && !handle) {
    throw new DiscoveryValidationError(400, 'INVALID_COLLECTION_ITEM');
  }
  const note = rawItem.note !== undefined && rawItem.note !== null
    ? stripBidiChars(String(rawItem.note)).trim().slice(0, 240)
    : '';
  return { type, id, slug, handle, note };
}

export function validateCollectionInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new DiscoveryValidationError(400, 'INVALID_REQUEST');
  }
  const collectionId = asOptionalUuid(input.collectionId ?? input.id, 'collection_id');

  if (typeof input.title !== 'string') {
    throw new DiscoveryValidationError(400, 'INVALID_TITLE');
  }
  const title = stripBidiChars(input.title).trim();
  if (title.length < 2 || title.length > 100) {
    throw new DiscoveryValidationError(400, 'INVALID_TITLE');
  }

  let slug = null;
  if (input.slug !== undefined && input.slug !== null && String(input.slug).trim() !== '') {
    if (typeof input.slug !== 'string') {
      throw new DiscoveryValidationError(400, 'INVALID_SLUG');
    }
    slug = stripBidiChars(input.slug).trim().toLowerCase();
    if (!COLLECTION_SLUG_RE.test(slug)) {
      throw new DiscoveryValidationError(400, 'INVALID_SLUG');
    }
  }

  if (input.description !== undefined && input.description !== null && typeof input.description !== 'string') {
    throw new DiscoveryValidationError(400, 'INVALID_DESCRIPTION');
  }
  const description = stripBidiChars(input.description ?? '').trim();
  if (description.length > 500) {
    throw new DiscoveryValidationError(400, 'INVALID_DESCRIPTION');
  }

  const visibility = String(input.visibility ?? 'public').trim().toLowerCase();
  if (!VALID_COLLECTION_VISIBILITIES.has(visibility)) {
    throw new DiscoveryValidationError(400, 'INVALID_VISIBILITY');
  }

  const itemKind = String(input.itemKind ?? 'mixed').trim().toLowerCase();
  if (!VALID_COLLECTION_ITEM_KINDS.has(itemKind)) {
    throw new DiscoveryValidationError(400, 'INVALID_ITEM_KIND');
  }

  let items = null;
  if (input.items !== undefined && input.items !== null) {
    if (!Array.isArray(input.items) || input.items.length > 100) {
      throw new DiscoveryValidationError(400, 'TOO_MANY_COLLECTION_ITEMS');
    }
    items = input.items.map(raw => normalizeCollectionItemDraft(raw, itemKind));
  } else if (input.itemIds !== undefined && input.itemIds !== null) {
    if (!Array.isArray(input.itemIds) || input.itemIds.length > 100) {
      throw new DiscoveryValidationError(400, 'TOO_MANY_COLLECTION_ITEMS');
    }
    const defaultType = itemKind === 'mixed' ? 'post' : itemKind;
    items = input.itemIds.map(rawId => ({
      type: defaultType,
      id: asUuid(rawId, 'item_id'),
      slug: null,
      handle: null,
      note: '',
    }));
  }

  return {
    collectionId,
    title,
    slug,
    description,
    visibility,
    itemKind,
    items,
  };
}

export function validateCollectionItemsMutation(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new DiscoveryValidationError(400, 'INVALID_REQUEST');
  }
  const collectionId = asUuid(input.collectionId ?? input.id, 'collection_id');
  const op = String(input.op ?? '').trim().toLowerCase();
  if (!['add', 'remove', 'reorder'].includes(op)) {
    throw new DiscoveryValidationError(400, 'INVALID_OP');
  }

  if (op === 'add') {
    const rawList = Array.isArray(input.items)
      ? input.items
      : (input.item ? [input.item] : []);
    if (rawList.length === 0 || rawList.length > 100) {
      throw new DiscoveryValidationError(400, 'INVALID_COLLECTION_ITEM');
    }
    return {
      collectionId,
      op,
      items: rawList.map(item => normalizeCollectionItemDraft(item, 'mixed')),
    };
  }

  if (op === 'remove') {
    const ids = [];
    const seen = new Set();
    const rawIds = Array.isArray(input.itemIds)
      ? input.itemIds
      : (input.itemId !== undefined ? [input.itemId] : []);
    for (const rawId of rawIds) {
      const id = asUuid(rawId, 'item_id');
      if (!seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    if (ids.length === 0) {
      throw new DiscoveryValidationError(400, 'INVALID_ITEM_ID');
    }
    return { collectionId, op, itemIds: ids };
  }

  // reorder
  if (!Array.isArray(input.orderedItemIds) || input.orderedItemIds.length > 100) {
    throw new DiscoveryValidationError(400, 'INVALID_ORDERED_ITEM_IDS');
  }
  const orderedItemIds = [];
  const seen = new Set();
  for (const rawId of input.orderedItemIds) {
    const id = asUuid(rawId, 'item_id');
    if (seen.has(id)) {
      throw new DiscoveryValidationError(400, 'INVALID_ORDERED_ITEM_IDS');
    }
    seen.add(id);
    orderedItemIds.push(id);
  }
  return { collectionId, op, orderedItemIds };
}

export function validateFeedConfigInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new DiscoveryValidationError(400, 'INVALID_REQUEST');
  }
  if (input.semanticSearchEnabled === true || input.semantic_search_enabled === true) {
    throw new DiscoveryValidationError(400, 'ADR_009_FTS_ONLY');
  }

  const configId = asOptionalUuid(input.configId ?? input.id, 'config_id');

  if (typeof input.name !== 'string') {
    throw new DiscoveryValidationError(400, 'INVALID_FEED_NAME');
  }
  const name = stripBidiChars(input.name).trim();
  if (name.length < 2 || name.length > 60) {
    throw new DiscoveryValidationError(400, 'INVALID_FEED_NAME');
  }

  let slug = null;
  if (input.slug !== undefined && input.slug !== null && String(input.slug).trim() !== '') {
    if (typeof input.slug !== 'string') {
      throw new DiscoveryValidationError(400, 'INVALID_SLUG');
    }
    slug = stripBidiChars(input.slug).trim().toLowerCase();
    if (!FEED_SLUG_RE.test(slug)) {
      throw new DiscoveryValidationError(400, 'INVALID_SLUG');
    }
  }

  if (input.description !== undefined && input.description !== null && typeof input.description !== 'string') {
    throw new DiscoveryValidationError(400, 'INVALID_DESCRIPTION');
  }
  const description = stripBidiChars(input.description ?? '').trim();
  if (description.length > 300) {
    throw new DiscoveryValidationError(400, 'INVALID_DESCRIPTION');
  }

  const targetingBucket = String(input.targetingBucket ?? 'all').trim();
  if (!VALID_TARGETING_BUCKETS.has(targetingBucket)) {
    throw new DiscoveryValidationError(400, 'INVALID_TARGETING_BUCKET');
  }

  const chronologicalOnly = input.chronologicalOnly === undefined ? true : Boolean(input.chronologicalOnly);
  const isPublic = input.isPublic === undefined ? false : Boolean(input.isPublic);
  const isDefault = input.isDefault === undefined ? false : Boolean(input.isDefault);
  const archived = input.archived === undefined ? false : Boolean(input.archived);

  const lookbackHours = input.lookbackHours !== undefined && input.lookbackHours !== null
    ? parseStrictPositiveInt(input.lookbackHours, 'INVALID_LOOKBACK_HOURS')
    : 240;
  if (lookbackHours < 1 || lookbackHours > 720) {
    throw new DiscoveryValidationError(400, 'INVALID_LOOKBACK_HOURS');
  }

  const recencyWeight = parseBoundedWeight(input.recencyWeight, 1.0, 'INVALID_FEED_WEIGHT');
  const tagWeight = parseBoundedWeight(input.tagWeight, 1.0, 'INVALID_FEED_WEIGHT');
  const followWeight = parseBoundedWeight(input.followWeight, 1.5, 'INVALID_FEED_WEIGHT');
  const ftsWeight = parseBoundedWeight(input.ftsWeight, 2.0, 'INVALID_FEED_WEIGHT');
  const diversityWeight = parseBoundedWeight(input.diversityWeight, 0.5, 'INVALID_FEED_WEIGHT');

  const includeTags = normalizeTagList(input.includeTags, 16, 'INVALID_INCLUDE_TAGS');
  const excludeTags = normalizeTagList(input.excludeTags, 16, 'INVALID_EXCLUDE_TAGS');
  const languages = normalizeLanguageList(input.languages);

  return {
    configId,
    name,
    slug,
    description,
    targetingBucket,
    chronologicalOnly,
    isPublic,
    isDefault,
    lookbackHours,
    recencyWeight,
    tagWeight,
    followWeight,
    ftsWeight,
    diversityWeight,
    includeTags,
    excludeTags,
    languages,
    archived,
    semanticSearchEnabled: false,
  };
}

/**
 * Deterministically scores and ranks custom-feed items (`feed_post` & `article`)
 * under ADR-009 FTS-first weights (no semantic vector search).
 */
export function scoreFeedItems(
  items = [],
  config = {},
  { nowMs = Date.now(), followedAuthorIds = new Set(), preferredTags = new Set() } = {},
) {
  const chronologicalOnly = Boolean(config.chronologicalOnly);
  const recencyWeight = Number(config.recencyWeight ?? 1.0);
  const tagWeight = Number(config.tagWeight ?? 1.0);
  const followWeight = Number(config.followWeight ?? 1.5);
  const ftsWeight = Number(config.ftsWeight ?? 2.0);
  const diversityWeight = Number(config.diversityWeight ?? 0.5);

  const includeSet = new Set(
    [
      ...(Array.isArray(config.includeTags) ? config.includeTags : []),
      ...(preferredTags instanceof Set ? preferredTags : []),
    ].map(t => String(t).toLowerCase()),
  );
  const excludeSet = new Set(
    (Array.isArray(config.excludeTags) ? config.excludeTags : []).map(t => String(t).toLowerCase()),
  );
  const langSet = new Set(
    (Array.isArray(config.languages) ? config.languages : []).map(l => String(l).toLowerCase()),
  );

  const filtered = [];
  for (const item of items) {
    if (!item) continue;
    const itemTags = [...new Set([
      ...(Array.isArray(item.tags) ? item.tags : []),
      ...(Array.isArray(item.hashtags) ? item.hashtags : []),
    ].map(t => String(t).toLowerCase()))];

    if (excludeSet.size > 0 && itemTags.some(t => excludeSet.has(t))) {
      continue;
    }
    if (Array.isArray(config.includeTags) && config.includeTags.length > 0) {
      const configInclude = new Set(config.includeTags.map(t => String(t).toLowerCase()));
      if (!itemTags.some(t => configInclude.has(t))) {
        continue;
      }
    }
    if (langSet.size > 0) {
      const itemLang = String(item.language || 'en').toLowerCase();
      if (!langSet.has(itemLang)) {
        continue;
      }
    }

    const createdMs = Number.isFinite(Date.parse(item.createdAt))
      ? Date.parse(item.createdAt)
      : Number(item.createdAtMs ?? nowMs);

    if (chronologicalOnly) {
      filtered.push({
        ...item,
        score: createdMs,
        createdAtMs: createdMs,
      });
      continue;
    }

    const ageHours = Math.max(0, (nowMs - createdMs) / 3_600_000);
    const recencyScore = (1 / (1 + ageHours / 24)) * recencyWeight;
    const ftsScore = Math.max(0, Number(item.ftsRank ?? 0)) * ftsWeight;
    const followScore = item.authorId && followedAuthorIds.has(item.authorId) ? followWeight : 0;
    const tagMatches = itemTags.reduce((acc, t) => acc + (includeSet.has(t) ? 1 : 0), 0);
    const tagScore = Math.min(3, tagMatches) * 0.5 * tagWeight;
    const baseScore = ftsScore + recencyScore + followScore + tagScore;

    filtered.push({
      ...item,
      baseScore,
      createdAtMs: createdMs,
    });
  }

  if (chronologicalOnly) {
    filtered.sort((a, b) => (b.createdAtMs - a.createdAtMs) || String(b.id).localeCompare(String(a.id)));
    return filtered;
  }

  // Sort by baseScore first so repeated-author diversity penalty applies deterministically
  filtered.sort((a, b) => (
    (b.baseScore - a.baseScore) ||
    (b.createdAtMs - a.createdAtMs) ||
    String(b.id).localeCompare(String(a.id))
  ));

  const authorCounts = new Map();
  const adjusted = filtered.map((item) => {
    const authorKey = item.authorId || '';
    const seen = authorCounts.get(authorKey) ?? 0;
    authorCounts.set(authorKey, seen + 1);
    const penalty = seen * diversityWeight * 0.5;
    const finalScore = Math.round((item.baseScore - penalty) * 10_000) / 10_000;
    const { baseScore: _drop, createdAtMs: _dropMs, ...rest } = item;
    return {
      ...rest,
      score: finalScore,
      _createdAtMs: item.createdAtMs,
    };
  });

  adjusted.sort((a, b) => (
    (b.score - a.score) ||
    (b._createdAtMs - a._createdAtMs) ||
    String(b.id).localeCompare(String(a.id))
  ));

  return adjusted.map(({ _createdAtMs: _drop, ...rest }) => rest);
}

export function validateShortLinkInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new DiscoveryValidationError(400, 'INVALID_REQUEST');
  }
  const rawUrl = stripBidiChars(input.targetUrl ?? input.url ?? '').trim();
  const inspection = inspectDiscoverySafeLink(rawUrl);
  if (!inspection.allowed || !inspection.url) {
    throw new DiscoveryValidationError(400, 'SAFELINK_URL_BLOCKED', { reasons: inspection.reasons });
  }

  let slug;
  if (input.slug !== undefined && input.slug !== null && String(input.slug).trim() !== '') {
    if (typeof input.slug !== 'string') {
      throw new DiscoveryValidationError(400, 'INVALID_SLUG');
    }
    slug = stripBidiChars(input.slug).trim();
    if (!SHORT_LINK_SLUG_RE.test(slug)) {
      throw new DiscoveryValidationError(400, 'INVALID_SLUG');
    }
  } else {
    slug = randomBytes(6).toString('base64url');
  }

  const targetType = String(input.targetType ?? 'external').trim().toLowerCase();
  if (!VALID_SHORT_LINK_TYPES.has(targetType)) {
    throw new DiscoveryValidationError(400, 'INVALID_TARGET_TYPE');
  }

  const targetRefId = asOptionalUuid(input.targetRefId, 'target_ref_id');

  let expiresAt = null;
  if (input.expiresAt !== undefined && input.expiresAt !== null && String(input.expiresAt).trim() !== '') {
    const ms = Date.parse(String(input.expiresAt));
    if (!Number.isFinite(ms) || ms <= Date.now()) {
      throw new DiscoveryValidationError(400, 'INVALID_EXPIRES_AT');
    }
    expiresAt = new Date(ms).toISOString();
  }

  return {
    slug,
    targetUrl: inspection.url,
    targetType,
    targetRefId,
    expiresAt,
    inspection,
  };
}

export function validateSafeLinkRuleInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new DiscoveryValidationError(400, 'INVALID_REQUEST');
  }
  const eventType = String(input.eventType ?? 'addRule').trim();
  if (!VALID_SAFELINK_EVENT_TYPES.has(eventType)) {
    throw new DiscoveryValidationError(400, 'INVALID_EVENT_TYPE');
  }
  const pattern = String(input.pattern ?? '').trim();
  if (!VALID_SAFELINK_PATTERNS.has(pattern)) {
    throw new DiscoveryValidationError(400, 'INVALID_PATTERN');
  }
  const action = String(input.action ?? '').trim().toLowerCase();
  if (!VALID_SAFELINK_ACTIONS.has(action)) {
    throw new DiscoveryValidationError(400, 'INVALID_ACTION');
  }
  if (typeof input.url !== 'string') {
    throw new DiscoveryValidationError(400, 'INVALID_URL');
  }
  const url = stripBidiChars(input.url).trim();
  if (url.length < 3 || url.length > 1024) {
    throw new DiscoveryValidationError(400, 'INVALID_URL');
  }
  const reason = input.reason !== undefined && input.reason !== null
    ? stripBidiChars(String(input.reason)).trim().slice(0, 300)
    : '';

  return { eventType, pattern, action, url, reason };
}

export function validateAccountLabelInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new DiscoveryValidationError(400, 'INVALID_REQUEST');
  }
  const op = String(input.op ?? '').trim().toLowerCase();
  if (op !== 'issue' && op !== 'revoke') {
    throw new DiscoveryValidationError(400, 'INVALID_OP');
  }
  const accountId = asUuid(input.accountId, 'account_id');
  const labelVal = stripBidiChars(String(input.labelVal ?? '')).trim().toLowerCase();
  if (!HIDE_AVATAR_LABELS.has(labelVal)) {
    throw new DiscoveryValidationError(400, 'INVALID_LABEL');
  }
  const reason = input.reason !== undefined && input.reason !== null
    ? stripBidiChars(String(input.reason)).trim().slice(0, 300)
    : '';
  return { op, accountId, labelVal, reason };
}

function isLoopbackHost(hostname) {
  return hostname === '127.0.0.1' || hostname === 'localhost';
}

export function parseOembedTargetUrl(rawUrl, origin = resolvePublicWebOrigin()) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new DiscoveryValidationError(400, 'INVALID_OEMBED_URL');
  }
  const clean = stripBidiChars(rawUrl).trim();
  let parsed;
  try {
    parsed = clean.startsWith('/') ? new URL(clean, origin) : new URL(clean);
  } catch {
    throw new DiscoveryValidationError(400, 'INVALID_OEMBED_URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new DiscoveryValidationError(400, 'INVALID_OEMBED_URL');
  }
  const canonicalOrigin = new URL(origin);
  const sameOrigin = parsed.origin === canonicalOrigin.origin;
  const bothLoopback = isLoopbackHost(canonicalOrigin.hostname) && isLoopbackHost(parsed.hostname) && parsed.protocol === 'http:';
  if (!sameOrigin && !bothLoopback) {
    throw new DiscoveryValidationError(400, 'INVALID_OEMBED_URL');
  }

  const pathname = parsed.pathname.replace(/\/+$/, '') || '/';

  // 1. /post/<uuid>
  const postMatch = /^\/post\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(pathname);
  if (postMatch) {
    return { kind: 'post', id: postMatch[1] };
  }

  // 2. /articles/<slug>
  const articleMatch = /^\/articles\/([a-z0-9][a-z0-9_-]{1,119})$/i.exec(pathname);
  if (articleMatch) {
    const authorParam = parsed.searchParams.get('author') || parsed.searchParams.get('authorHandle');
    const authorHandle = authorParam
      ? stripBidiChars(authorParam).trim().replace(/^@+/, '').toLowerCase()
      : null;
    return { kind: 'article', slug: articleMatch[1].toLowerCase(), authorHandle };
  }

  // 3. /starter-packs/<slug>
  const packMatch = /^\/starter-packs\/([a-z0-9][a-z0-9_-]{1,64})$/i.exec(pathname);
  if (packMatch) {
    return { kind: 'starter_pack', slug: packMatch[1].toLowerCase() };
  }

  // 4. /collections/<idOrSlug>
  const colMatch = /^\/collections\/([^/]+)$/.exec(pathname);
  if (colMatch) {
    const idOrSlug = decodeURIComponent(colMatch[1]).trim();
    const ownerParam = parsed.searchParams.get('owner') || parsed.searchParams.get('ownerHandle');
    const ownerHandle = ownerParam
      ? stripBidiChars(ownerParam).trim().replace(/^@+/, '').toLowerCase()
      : null;
    if (UUID_RE.test(idOrSlug)) {
      return { kind: 'collection', id: idOrSlug, slug: null, ownerHandle };
    }
    const cleanSlug = idOrSlug.toLowerCase();
    if (COLLECTION_SLUG_RE.test(cleanSlug)) {
      return { kind: 'collection', id: null, slug: cleanSlug, ownerHandle };
    }
  }

  throw new DiscoveryValidationError(400, 'INVALID_OEMBED_URL');
}

export function buildOembedPayload({
  target,
  item,
  origin = resolvePublicWebOrigin(),
  maxWidth = 550,
}) {
  const parsedWidth = Number(maxWidth);
  const width = Number.isFinite(parsedWidth) ? Math.max(200, Math.min(800, Math.round(parsedWidth))) : 550;
  const baseOrigin = String(origin).replace(/\/+$/, '');
  const authorHandle = item.authorHandle ? String(item.authorHandle).replace(/^@+/, '') : null;
  const authorName = String(item.authorStageName || authorHandle || 'MAN-FUND Creator');
  const authorUrl = authorHandle ? `${baseOrigin}/u/${encodeURIComponent(authorHandle)}` : baseOrigin;
  const title = String(item.title || 'MAN-FUND');

  if (target.kind === 'post') {
    const embedUrl = `${baseOrigin}/embed/post/${encodeURIComponent(item.id)}`;
    const html = `<iframe src="${escapeXmlAttribute(embedUrl)}" title="${escapeXmlAttribute(title)}" width="${width}" height="320" style="border:0;max-width:100%" loading="lazy"></iframe>`;
    return {
      type: 'rich',
      version: '1.0',
      title,
      author_name: authorName,
      author_url: authorUrl,
      provider_name: 'MAN-FUND',
      provider_url: baseOrigin,
      cache_age: 300,
      width,
      height: 320,
      html,
    };
  }

  let canonicalUrl = baseOrigin;
  if (target.kind === 'article') {
    const q = authorHandle ? `?author=${encodeURIComponent(authorHandle)}` : '';
    canonicalUrl = `${baseOrigin}/articles/${encodeURIComponent(item.slug)}${q}`;
  } else if (target.kind === 'starter_pack') {
    canonicalUrl = `${baseOrigin}/starter-packs/${encodeURIComponent(item.slug)}`;
  } else if (target.kind === 'collection') {
    canonicalUrl = `${baseOrigin}/collections/${encodeURIComponent(item.id)}`;
  }

  const summary = String(item.summary || item.description || '').trim();
  const summaryHtml = summary ? `<p>${escapeXml(summary)}</p>` : '';
  const html = `<blockquote class="manfund-embed"><p><strong>${escapeXml(title)}</strong></p>${summaryHtml}<a href="${escapeXmlAttribute(canonicalUrl)}">${escapeXml(canonicalUrl)}</a></blockquote>`;

  return {
    type: 'rich',
    version: '1.0',
    title,
    author_name: authorName,
    author_url: authorUrl,
    provider_name: 'MAN-FUND',
    provider_url: baseOrigin,
    cache_age: 300,
    width,
    height: null,
    html,
  };
}

export function buildAppleAppSiteAssociation() {
  return {
    applinks: {
      apps: [],
      details: [
        {
          appIDs: ['0000000000.app.manfund.synthetic'],
          components: [
            { '/': '/u/*' },
            { '/': '/starter-packs/*' },
            { '/': '/collections/*' },
            { '/': '/l/*' },
            { '/': '/post/*' },
            { '/': '/articles/*' },
          ],
          paths: ['/u/*', '/starter-packs/*', '/collections/*', '/l/*', '/post/*', '/articles/*'],
        },
      ],
    },
    webcredentials: {
      apps: ['0000000000.app.manfund.synthetic'],
    },
  };
}

export function buildAndroidAssetLinks() {
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: 'app.manfund.synthetic',
        sha256_cert_fingerprints: [
          '00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00',
        ],
      },
    },
  ];
}

export function buildAtprotoDid() {
  return 'did:web:manfund.synthetic.invalid';
}

export function getDiscoveryCursorSecret() {
  return process.env.SEARCH_CURSOR_SECRET || 'manfund-synthetic-discovery-cursor-key';
}

export function encodeDiscoveryCursor({ rank, id, scopeKey, filterKey }) {
  return encodeSearchCursor({
    rank,
    id,
    scopeKey,
    filterKey,
    secret: getDiscoveryCursorSecret(),
  });
}

export function decodeDiscoveryCursor({ cursor, expectedScopeKey, expectedFilterKey }) {
  try {
    return decodeSearchCursor({
      cursor,
      expectedScopeKey,
      expectedFilterKey,
      secret: getDiscoveryCursorSecret(),
    });
  } catch {
    throw new DiscoveryValidationError(400, 'INVALID_CURSOR');
  }
}

function hmacSignDiscoveryCursor(payloadB64, secret) {
  return createHmac('sha256', secret).update(payloadB64).digest('base64url');
}

export function encodeDiscoveryKeysetCursor({ payload, scopeKey, filterKey }) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new DiscoveryValidationError(400, 'INVALID_CURSOR');
  }
  const secret = getDiscoveryCursorSecret();
  const envelope = {
    v: 2,
    s: String(scopeKey),
    f: String(filterKey),
    p: payload,
  };
  const b64 = Buffer.from(JSON.stringify(envelope), 'utf8').toString('base64url');
  return `${b64}.${hmacSignDiscoveryCursor(b64, secret)}`;
}

export function decodeDiscoveryKeysetCursor({ cursor, expectedScopeKey, expectedFilterKey }) {
  if (typeof cursor !== 'string' || !cursor.includes('.')) {
    throw new DiscoveryValidationError(400, 'INVALID_CURSOR');
  }
  const parts = cursor.split('.');
  if (parts.length !== 2) {
    throw new DiscoveryValidationError(400, 'INVALID_CURSOR');
  }
  const [b64, sig] = parts;
  if (!b64 || !sig) {
    throw new DiscoveryValidationError(400, 'INVALID_CURSOR');
  }
  const expectedSig = hmacSignDiscoveryCursor(b64, getDiscoveryCursorSecret());
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new DiscoveryValidationError(400, 'INVALID_CURSOR');
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
  } catch {
    throw new DiscoveryValidationError(400, 'INVALID_CURSOR');
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    parsed.v !== 2 ||
    parsed.s !== String(expectedScopeKey) ||
    parsed.f !== String(expectedFilterKey) ||
    !parsed.p ||
    typeof parsed.p !== 'object' ||
    Array.isArray(parsed.p)
  ) {
    throw new DiscoveryValidationError(400, 'INVALID_CURSOR');
  }
  return parsed.p;
}
