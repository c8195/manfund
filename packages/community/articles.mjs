import { randomBytes } from 'node:crypto';
import {
  renderArticleMarkdown,
  slugifyTitle,
  stripBidiChars,
} from '../platform/markdown-safe.mjs';
import {
  buildAtomFeed,
  buildRssFeed,
  inspectSafeLink,
} from '../platform/safelink.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ARTICLE_SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,119}$/;
const SERIES_SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,80}$/;
const TAG_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const PG_INT32_MAX = 2147483647;
const DEFAULT_PUBLIC_WEB_ORIGIN = 'http://127.0.0.1:3000';

export const M5_ARTICLE_ROUTES = new Set([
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
]);

export const VALID_AI_DISCLOSURE_LEVELS = new Set([
  'NONE',
  'ASSISTED_EDITING',
  'CO_GENERATED',
  'FULL_GENERATED',
]);

export const VALID_ARTICLE_STATUSES = new Set([
  'DRAFT',
  'PUBLISHED',
  'UNLISTED',
  'ARCHIVED',
]);

export const VALID_CONTEXT_NOTE_KINDS = new Set([
  'CONTEXT',
  'CORRECTION',
  'SOURCE',
]);

export const VALID_CONTEXT_NOTE_STATUSES = new Set([
  'PROPOSED',
  'PUBLISHED',
  'DISMISSED',
]);

export const VALID_COAUTHOR_DECISIONS = new Set([
  'ACCEPTED',
  'DECLINED',
]);

export class ArticleValidationError extends Error {
  constructor(status, code, extra = undefined) {
    super(code);
    this.name = 'ArticleValidationError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function asUuid(val, field = 'ID') {
  if (typeof val !== 'string' || !UUID_RE.test(val.trim())) {
    throw new ArticleValidationError(400, `INVALID_${field.toUpperCase()}`);
  }
  return val.trim();
}

export function asOptionalUuid(val, field = 'ID') {
  if (val === undefined || val === null || val === '') return null;
  return asUuid(val, field);
}

export function parseStrictPositiveInt(val, errorCode = 'INVALID_INTEGER') {
  let parsed;
  if (typeof val === 'number') {
    if (!Number.isSafeInteger(val)) throw new ArticleValidationError(400, errorCode);
    parsed = val;
  } else if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!/^\d+$/.test(trimmed)) throw new ArticleValidationError(400, errorCode);
    parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed)) throw new ArticleValidationError(400, errorCode);
  } else {
    throw new ArticleValidationError(400, errorCode);
  }
  if (parsed < 1 || parsed > PG_INT32_MAX) {
    throw new ArticleValidationError(400, errorCode);
  }
  return parsed;
}

export function normalizeTags(rawTags) {
  if (rawTags === undefined || rawTags === null) return [];
  if (!Array.isArray(rawTags)) {
    throw new ArticleValidationError(400, 'INVALID_TAGS');
  }
  const seen = new Set();
  const normalized = [];
  for (const item of rawTags) {
    if (typeof item !== 'string' && typeof item !== 'number') {
      throw new ArticleValidationError(400, 'INVALID_TAG');
    }
    const clean = stripBidiChars(String(item)).trim().replace(/^#/, '').toLowerCase();
    if (!clean) continue;
    if (!TAG_RE.test(clean)) {
      throw new ArticleValidationError(400, 'INVALID_TAG', { tag: clean });
    }
    if (!seen.has(clean)) {
      seen.add(clean);
      normalized.push(clean);
      if (normalized.length > 4) {
        throw new ArticleValidationError(400, 'TOO_MANY_TAGS');
      }
    }
  }
  return normalized;
}

export function validateCanonicalUrl(rawUrl) {
  if (rawUrl === undefined || rawUrl === null || String(rawUrl).trim() === '') {
    return null;
  }
  if (typeof rawUrl !== 'string') {
    throw new ArticleValidationError(400, 'INVALID_CANONICAL_URL');
  }
  const clean = stripBidiChars(rawUrl).trim();
  if (!clean || clean.length > 1024 || /\s/.test(clean) || !/^https?:\/\/[^@\s]+$/i.test(clean)) {
    throw new ArticleValidationError(400, 'INVALID_CANONICAL_URL');
  }
  const safe = inspectSafeLink(clean);
  if (!safe.allowed || safe.reasons.includes('EMBEDDED_CREDENTIALS')) {
    throw new ArticleValidationError(400, 'INVALID_CANONICAL_URL', { reasons: safe.reasons });
  }
  return safe.url;
}

export function validateCoverImageUrl(rawUrl) {
  if (rawUrl === undefined || rawUrl === null || String(rawUrl).trim() === '') {
    return null;
  }
  if (typeof rawUrl !== 'string') {
    throw new ArticleValidationError(400, 'INVALID_COVER_IMAGE_URL');
  }
  const clean = stripBidiChars(rawUrl).trim();
  if (!clean || clean.length > 1024 || /\s/.test(clean) || !/^https:\/\/[^@\s]+$/i.test(clean)) {
    throw new ArticleValidationError(400, 'INVALID_COVER_IMAGE_URL');
  }
  const safe = inspectSafeLink(clean);
  if (!safe.allowed || !safe.url?.startsWith('https://') || safe.reasons.includes('EMBEDDED_CREDENTIALS')) {
    throw new ArticleValidationError(400, 'INVALID_COVER_IMAGE_URL', { reasons: safe.reasons });
  }
  return safe.url;
}

export function validateArticleInput(input = {}, { isUpdate = false, existing = null } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ArticleValidationError(400, 'INVALID_REQUEST');
  }

  const rawTitle = input.title !== undefined
    ? input.title
    : (isUpdate && existing ? existing.title : '');
  if (typeof rawTitle !== 'string') {
    throw new ArticleValidationError(400, 'INVALID_TITLE');
  }
  const title = stripBidiChars(rawTitle).trim();
  if (title.length < 3 || title.length > 180) {
    throw new ArticleValidationError(400, 'INVALID_TITLE');
  }

  const rawSummary = input.summary !== undefined
    ? input.summary
    : (isUpdate && existing ? (existing.summary ?? '') : '');
  if (rawSummary !== null && typeof rawSummary !== 'string') {
    throw new ArticleValidationError(400, 'INVALID_ARTICLE_SUMMARY');
  }
  const summary = stripBidiChars(rawSummary ?? '').trim();
  if (summary.length > 300) {
    throw new ArticleValidationError(400, 'INVALID_ARTICLE_SUMMARY');
  }

  const rawBody = input.bodyMarkdown !== undefined
    ? input.bodyMarkdown
    : (isUpdate && existing ? (existing.body_markdown ?? existing.bodyMarkdown ?? '') : '');
  if (typeof rawBody !== 'string') {
    throw new ArticleValidationError(400, 'INVALID_BODY');
  }
  const bodyMarkdown = stripBidiChars(rawBody);
  const bodyHadBidi = bodyMarkdown !== rawBody;
  if (bodyMarkdown.trim().length < 1 || bodyMarkdown.length > 100_000) {
    throw new ArticleValidationError(400, 'INVALID_BODY');
  }

  let slug;
  if (input.slug !== undefined && input.slug !== null && String(input.slug).trim() !== '') {
    if (typeof input.slug !== 'string') {
      throw new ArticleValidationError(400, 'INVALID_SLUG');
    }
    slug = stripBidiChars(input.slug).trim().toLowerCase();
    if (!ARTICLE_SLUG_RE.test(slug)) {
      throw new ArticleValidationError(400, 'INVALID_SLUG');
    }
  } else if (isUpdate && existing?.slug) {
    slug = existing.slug;
  } else {
    const uniqueSuffix = input.slugSuffix
      ? String(input.slugSuffix)
      : randomBytes(3).toString('hex');
    slug = slugifyTitle(title, { uniqueSuffix, maxLength: 120 });
    if (!ARTICLE_SLUG_RE.test(slug)) {
      throw new ArticleValidationError(400, 'INVALID_SLUG');
    }
  }

  const tags = input.tags !== undefined
    ? normalizeTags(input.tags)
    : (isUpdate && existing ? normalizeTags(existing.tags ?? []) : []);

  const canonicalUrl = input.canonicalUrl !== undefined
    ? validateCanonicalUrl(input.canonicalUrl)
    : (isUpdate && existing ? (existing.canonical_url ?? existing.canonicalUrl ?? null) : null);

  const coverImageUrl = input.coverImageUrl !== undefined
    ? validateCoverImageUrl(input.coverImageUrl)
    : (isUpdate && existing ? (existing.cover_image_url ?? existing.coverImageUrl ?? null) : null);

  const coverMediaId = input.coverMediaId !== undefined
    ? asOptionalUuid(input.coverMediaId, 'cover_media_id')
    : (isUpdate && existing ? (existing.cover_media_id ?? existing.coverMediaId ?? null) : null);

  const rawDisclosure = input.aiDisclosureLevel !== undefined
    ? input.aiDisclosureLevel
    : (isUpdate && existing ? (existing.ai_disclosure_level ?? existing.aiDisclosureLevel ?? 'NONE') : 'NONE');
  const aiDisclosureLevel = String(rawDisclosure || 'NONE').trim().toUpperCase();
  if (!VALID_AI_DISCLOSURE_LEVELS.has(aiDisclosureLevel)) {
    throw new ArticleValidationError(400, 'INVALID_AI_DISCLOSURE_LEVEL');
  }

  const rawStatus = input.status !== undefined
    ? input.status
    : (isUpdate && existing ? (existing.status ?? 'DRAFT') : 'DRAFT');
  const status = String(rawStatus || 'DRAFT').trim().toUpperCase();
  if (!VALID_ARTICLE_STATUSES.has(status)) {
    throw new ArticleValidationError(400, 'INVALID_STATUS');
  }

  const seriesId = input.seriesId !== undefined
    ? asOptionalUuid(input.seriesId, 'series_id')
    : (isUpdate && existing ? (existing.series_id ?? existing.seriesId ?? null) : null);

  let seriesPosition;
  if (input.seriesPosition !== undefined) {
    seriesPosition = input.seriesPosition === null || input.seriesPosition === ''
      ? null
      : parseStrictPositiveInt(input.seriesPosition, 'INVALID_SERIES_POSITION');
  } else if (isUpdate && existing) {
    seriesPosition = existing.series_position ?? existing.seriesPosition ?? null;
  } else {
    seriesPosition = null;
  }

  const organizationId = input.organizationId !== undefined
    ? asOptionalUuid(input.organizationId, 'organization_id')
    : (isUpdate && existing ? (existing.organization_id ?? existing.organizationId ?? null) : null);

  const subcommunityId = input.subcommunityId !== undefined
    ? asOptionalUuid(input.subcommunityId, 'subcommunity_id')
    : (isUpdate && existing ? (existing.subcommunity_id ?? existing.subcommunityId ?? null) : null);

  const rendered = renderArticleMarkdown(bodyMarkdown);

  return {
    title,
    slug,
    summary,
    bodyMarkdown,
    bodyHtml: rendered.html,
    toc: rendered.toc,
    wordCount: rendered.wordCount,
    readingTimeMinutes: Math.max(1, rendered.readingTimeMinutes),
    bidiStripped: bodyHadBidi || rendered.bidiStripped,
    tags,
    canonicalUrl,
    coverImageUrl,
    coverMediaId,
    aiDisclosureLevel,
    status,
    seriesId,
    seriesPosition,
    organizationId,
    subcommunityId,
  };
}

export function validateSeriesInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ArticleValidationError(400, 'INVALID_REQUEST');
  }
  if (typeof input.title !== 'string') {
    throw new ArticleValidationError(400, 'INVALID_SERIES_TITLE');
  }
  const title = stripBidiChars(input.title).trim();
  if (title.length < 2 || title.length > 120) {
    throw new ArticleValidationError(400, 'INVALID_SERIES_TITLE');
  }

  let slug;
  if (input.slug !== undefined && input.slug !== null && String(input.slug).trim() !== '') {
    if (typeof input.slug !== 'string') {
      throw new ArticleValidationError(400, 'INVALID_SERIES_SLUG');
    }
    slug = stripBidiChars(input.slug).trim().toLowerCase();
  } else {
    slug = slugifyTitle(title, { maxLength: 80 });
  }
  if (!SERIES_SLUG_RE.test(slug)) {
    throw new ArticleValidationError(400, 'INVALID_SERIES_SLUG');
  }

  if (input.description !== undefined && input.description !== null && typeof input.description !== 'string') {
    throw new ArticleValidationError(400, 'INVALID_SERIES_DESCRIPTION');
  }
  const description = stripBidiChars(input.description ?? '').trim();
  if (description.length > 500) {
    throw new ArticleValidationError(400, 'INVALID_SERIES_DESCRIPTION');
  }

  const organizationId = asOptionalUuid(input.organizationId, 'organization_id');
  const subcommunityId = asOptionalUuid(input.subcommunityId, 'subcommunity_id');

  let orderedArticleIds = null;
  if (input.orderedArticleIds !== undefined && input.orderedArticleIds !== null) {
    if (!Array.isArray(input.orderedArticleIds) || input.orderedArticleIds.length > 200) {
      throw new ArticleValidationError(400, 'INVALID_ORDERED_ARTICLE_IDS');
    }
    const seen = new Set();
    orderedArticleIds = [];
    for (const rawId of input.orderedArticleIds) {
      const cleanId = asUuid(rawId, 'article_id');
      if (seen.has(cleanId)) {
        throw new ArticleValidationError(400, 'INVALID_ORDERED_ARTICLE_IDS');
      }
      seen.add(cleanId);
      orderedArticleIds.push(cleanId);
    }
  }

  return {
    title,
    slug,
    description,
    organizationId,
    subcommunityId,
    orderedArticleIds,
  };
}

export function validateContextNoteInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ArticleValidationError(400, 'INVALID_REQUEST');
  }
  if (typeof input.noteText !== 'string') {
    throw new ArticleValidationError(400, 'INVALID_NOTE_TEXT');
  }
  const noteText = stripBidiChars(input.noteText).trim();
  if (noteText.length < 10 || noteText.length > 1000) {
    throw new ArticleValidationError(400, 'INVALID_NOTE_TEXT');
  }
  const noteKind = String(input.noteKind || 'CONTEXT').trim().toUpperCase();
  if (!VALID_CONTEXT_NOTE_KINDS.has(noteKind)) {
    throw new ArticleValidationError(400, 'INVALID_NOTE_KIND');
  }
  return {
    noteText,
    noteKind,
  };
}

/**
 * Resolves the canonical public web origin strictly from PUBLIC_WEB_ORIGIN
 * (https:// or loopback http://127.0.0.1[:port] / http://localhost[:port]),
 * falling back to http://127.0.0.1:3000. Never trusts inbound Host headers.
 */
export function resolvePublicWebOrigin(envOrigin = process.env.PUBLIC_WEB_ORIGIN) {
  const raw = typeof envOrigin === 'string' ? envOrigin.trim().replace(/\/+$/, '') : '';
  if (!raw) return DEFAULT_PUBLIC_WEB_ORIGIN;
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) return DEFAULT_PUBLIC_WEB_ORIGIN;
    if (parsed.protocol === 'https:' && parsed.hostname) {
      return parsed.origin;
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    ) {
      return parsed.origin;
    }
  } catch {
    // Fall back to safe loopback default
  }
  return DEFAULT_PUBLIC_WEB_ORIGIN;
}

function buildArticleWebLink(origin, article) {
  const slug = encodeURIComponent(article.slug);
  const authorQuery = article.authorHandle
    ? `?author=${encodeURIComponent(article.authorHandle)}`
    : '';
  return `${origin}/articles/${slug}${authorQuery}`;
}

function buildFeedSelfUrl(origin, path, { tag, seriesSlug, authorHandle } = {}) {
  const sp = new URLSearchParams();
  if (tag) sp.set('tag', tag);
  if (seriesSlug) sp.set('series', seriesSlug);
  if (authorHandle) sp.set('author', authorHandle);
  const qs = sp.toString();
  return `${origin}${path}${qs ? `?${qs}` : ''}`;
}

function describeFeedScope({ tag, seriesSlug, authorHandle } = {}) {
  const parts = [];
  if (tag) parts.push(`#${tag}`);
  if (seriesSlug) parts.push(`series:${seriesSlug}`);
  if (authorHandle) parts.push(`@${authorHandle}`);
  return parts.length > 0 ? `MAN-FUND Articles (${parts.join(', ')})` : 'MAN-FUND Articles';
}

export function buildArticlesRssFeed({
  origin = resolvePublicWebOrigin(),
  articles = [],
  tag = null,
  seriesSlug = null,
  authorHandle = null,
} = {}) {
  const title = describeFeedScope({ tag, seriesSlug, authorHandle });
  const link = `${origin}/articles`;
  const selfUrl = buildFeedSelfUrl(origin, '/api/proxy/articles/feed.rss', { tag, seriesSlug, authorHandle });
  const items = articles.map((a) => ({
    id: `urn:manfund:article:${a.id}`,
    title: a.title,
    link: buildArticleWebLink(origin, a),
    summary: a.summary || a.title,
    contentHtml: a.bodyHtml || '',
    author: a.authorStageName || a.authorHandle || 'MAN-FUND Creator',
    publishedAt: a.publishedAt ?? a.createdAt,
    updatedAt: a.editedAt ?? a.updatedAt ?? a.publishedAt ?? a.createdAt,
    tags: Array.isArray(a.tags) ? a.tags : [],
  }));
  return buildRssFeed({
    title,
    link,
    description: `${title} — Published long-form articles`,
    selfUrl,
    language: 'en',
    items,
  });
}

export function buildArticlesAtomFeed({
  origin = resolvePublicWebOrigin(),
  articles = [],
  tag = null,
  seriesSlug = null,
  authorHandle = null,
} = {}) {
  const title = describeFeedScope({ tag, seriesSlug, authorHandle });
  const link = `${origin}/articles`;
  const selfUrl = buildFeedSelfUrl(origin, '/api/proxy/articles/feed.atom', { tag, seriesSlug, authorHandle });
  const items = articles.map((a) => ({
    id: `urn:manfund:article:${a.id}`,
    title: a.title,
    link: buildArticleWebLink(origin, a),
    summary: a.summary || a.title,
    contentHtml: a.bodyHtml || '',
    author: a.authorStageName || a.authorHandle || 'MAN-FUND Creator',
    publishedAt: a.publishedAt ?? a.createdAt,
    updatedAt: a.editedAt ?? a.updatedAt ?? a.publishedAt ?? a.createdAt,
    tags: Array.isArray(a.tags) ? a.tags : [],
  }));
  return buildAtomFeed({
    id: selfUrl,
    title,
    link,
    selfUrl,
    updated: articles[0]?.editedAt ?? articles[0]?.publishedAt ?? articles[0]?.createdAt ?? new Date(0),
    items,
  });
}
