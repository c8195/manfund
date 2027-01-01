import { createHash } from 'node:crypto';
import { evaluateCustomFilters } from '../platform/moderation-filters.mjs';
import {
  evaluateThreadgate,
  FeedValidationError,
  parseStrictInt,
  VALID_QUOTE_MODES,
  VALID_REPLY_SCOPES,
  validateAttachmentsInput,
  validateFeedPostInput,
  validatePollV2,
  validateSurveyAnswers,
  validateSurveyInput,
} from './feed-v2.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = value => createHash('sha256').update(value).digest();

export const M4_FEED_ROUTES = new Set([
  'feed/timeline',
  'feed/post',
  'feed/posts/create',
  'feed/posts/edit',
  'feed/posts/revisions',
  'feed/posts/delete',
  'feed/threadgate',
  'feed/quotes',
  'feed/quotes/detach',
  'feed/quotes/approve',
  'feed/likes/toggle',
  'feed/reposts/toggle',
  'feed/bookmarks',
  'feed/bookmarks/toggle',
  'feed/polls',
  'feed/polls/create',
  'feed/polls/vote',
  'feed/polls/skip',
  'feed/surveys',
  'feed/surveys/create',
  'feed/surveys/respond',
]);

const OPTIONAL_AUTH_ROUTES = new Set([
  'feed/timeline',
  'feed/post',
  'feed/posts/revisions',
  'feed/quotes',
  'feed/polls',
  'feed/surveys',
]);

function asUuid(val, field = 'ID') {
  if (typeof val !== 'string' || !UUID_RE.test(val.trim())) {
    throw new FeedValidationError(400, `INVALID_${field.toUpperCase()}`);
  }
  return val.trim();
}

function parseOptionalRequestId(val) {
  if (val === undefined || val === null || val === '') return null;
  if (typeof val !== 'string') {
    throw new FeedValidationError(400, 'INVALID_REQUEST_ID');
  }
  const trimmed = val.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > 128 || /[\u0000-\u001F\u007F]/.test(trimmed)) {
    throw new FeedValidationError(400, 'INVALID_REQUEST_ID');
  }
  return trimmed;
}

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
  if (err instanceof FeedValidationError) {
    return [err.status, { error: err.code, ...(err.extra || {}) }];
  }
  const rawMsg = String(err?.message || '').split('\n')[0].trim();
  const code = err?.code || '';
  if (rawMsg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (rawMsg.includes('ADR_012_DISABLED')) return [403, { error: 'ADR_012_DISABLED' }];
  if (rawMsg.includes('SUBCOMMUNITY_MEMBERSHIP_REQUIRED')) return [403, { error: 'SUBCOMMUNITY_MEMBERSHIP_REQUIRED' }];
  if (rawMsg.includes('THREADGATE_REPLY_DENIED')) return [403, { error: 'THREADGATE_REPLY_DENIED' }];
  if (rawMsg.includes('QUOTE_NOT_ALLOWED')) return [403, { error: 'QUOTE_NOT_ALLOWED' }];
  if (rawMsg.includes('BLOCKED_USER')) return [403, { error: 'BLOCKED_USER' }];
  if (rawMsg.includes('POLL_CLOSED')) return [409, { error: 'POLL_CLOSED' }];
  if (rawMsg.includes('POLL_ALREADY_SKIPPED')) return [409, { error: 'POLL_ALREADY_SKIPPED' }];
  if (rawMsg.includes('POLL_ALREADY_VOTED')) return [409, { error: 'POLL_ALREADY_VOTED' }];
  if (rawMsg.includes('SURVEY_CLOSED')) return [409, { error: 'SURVEY_CLOSED' }] ;
  if (rawMsg.includes('SURVEY_ALREADY_SUBMITTED')) return [409, { error: 'SURVEY_ALREADY_SUBMITTED' }];
  if (rawMsg === 'NOT_FOUND' || rawMsg.endsWith('_NOT_FOUND')) {
    return [404, { error: rawMsg }];
  }
  if (code === '42501' || rawMsg.includes('FORBIDDEN')) {
    const safe = /^[A-Z0-9_]{3,64}$/.test(rawMsg) ? rawMsg : 'FORBIDDEN';
    return [403, { error: safe }];
  }
  if (code === '23505') return [409, { error: 'CONFLICT' }];
  if (
    code === '23514' ||
    code === '22023' ||
    code === '22P02' ||
    code === 'P0001' ||
    rawMsg.startsWith('INVALID_') ||
    rawMsg.startsWith('MAX_') ||
    rawMsg.startsWith('SPAM_') ||
    rawMsg.startsWith('SOURCE_') ||
    rawMsg.startsWith('UNSAFE_')
  ) {
    const safe = /^[A-Z0-9_]{3,64}$/.test(rawMsg) ? rawMsg : 'INVALID_REQUEST';
    return [400, { error: safe }];
  }
  if (code === '23503') return [400, { error: 'REFERENCE_NOT_FOUND' }];
  return [500, { error: 'FEED_ERROR' }];
}

async function resolveMentionAccountIds(client, handles, extraIds = []) {
  const ids = [];
  const seen = new Set();

  if (Array.isArray(extraIds)) {
    for (const rawId of extraIds) {
      if (typeof rawId === 'string' && UUID_RE.test(rawId.trim())) {
        const cleanId = rawId.trim();
        if (!seen.has(cleanId)) {
          seen.add(cleanId);
          ids.push(cleanId);
        }
      }
    }
  }

  if (Array.isArray(handles) && handles.length > 0) {
    const { rows } = await client.query(
      'SELECT account_id FROM mf_profile.public_search_profiles WHERE handle = ANY($1::text[])',
      [handles],
    );
    for (const r of rows) {
      if (r.account_id && !seen.has(r.account_id)) {
        seen.add(r.account_id);
        ids.push(r.account_id);
      }
    }
  }

  return ids.slice(0, 20);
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

async function hydratePosts(client, postRows, actorId, customFilters = null) {
  if (!Array.isArray(postRows) || postRows.length === 0) return [];

  const postIds = postRows.map(r => r.id);
  const authorIds = [...new Set(postRows.map(r => r.author_id).filter(Boolean))];
  const pollIds = [...new Set(postRows.map(r => r.poll_id).filter(Boolean))];

  // 1. Author profiles
  const profilesByAuthor = new Map();
  if (authorIds.length > 0) {
    const { rows } = await client.query(
      'SELECT account_id, handle, stage_name FROM mf_profile.public_search_profiles WHERE account_id = ANY($1::uuid[])',
      [authorIds],
    );
    for (const r of rows) profilesByAuthor.set(r.account_id, r);
  }

  // 2. Viewer interactions
  const likedSet = new Set();
  const repostedSet = new Set();
  const bookmarkedSet = new Set();
  if (actorId) {
    const likesRes = await client.query(
      'SELECT post_id FROM mf_community.feed_like WHERE account_id = $1 AND post_id = ANY($2::uuid[])',
      [actorId, postIds],
    );
    const repostsRes = await client.query(
      'SELECT post_id FROM mf_community.feed_repost WHERE account_id = $1 AND post_id = ANY($2::uuid[])',
      [actorId, postIds],
    );
    const savedRes = await client.query(
      'SELECT post_id FROM mf_community.saved_item WHERE account_id = $1 AND post_id = ANY($2::uuid[])',
      [actorId, postIds],
    );
    for (const r of likesRes.rows) likedSet.add(r.post_id);
    for (const r of repostsRes.rows) repostedSet.add(r.post_id);
    for (const r of savedRes.rows) bookmarkedSet.add(r.post_id);
  }

  // 3. Attachments + cleared previews
  const attachmentsByPost = new Map();
  const { rows: attRows } = await client.query(
    `SELECT
       a.id,
       a.post_id,
       a.attachment_kind,
       a.portfolio_item_id,
       a.media_id,
       a.url,
       a.alt_text,
       a.sort_order,
       a.width,
       a.height,
       a.is_gallery_promoted,
       pi.scan_status AS pi_scan_status,
       mf_community.get_attachment_scan_status(a.id) AS mo_scan_status,
       mf_community.get_cleared_attachment_preview(a.id) AS preview_data_url,
       mf_community.get_attachment_media_metadata(a.id) AS media_metadata
     FROM mf_community.feed_post_attachment a
     LEFT JOIN mf_profile.portfolio_item pi ON pi.id = a.portfolio_item_id
     WHERE a.post_id = ANY($1::uuid[])
     ORDER BY a.post_id ASC, a.sort_order ASC`,
    [postIds],
  );
  for (const a of attRows) {
    const mm = a.media_metadata && typeof a.media_metadata === 'object' ? a.media_metadata : null;
    const scanStatus = a.attachment_kind === 'LINK_CARD'
      ? null
      : (a.pi_scan_status ?? a.mo_scan_status ?? mm?.scanStatus ?? (a.preview_data_url ? (a.portfolio_item_id ? 'CLEAN' : 'CLEARED') : 'PENDING'));
    const width = a.width !== null && a.width !== undefined
      ? Number(a.width)
      : (mm?.width !== null && mm?.width !== undefined ? Number(mm.width) : null);
    const height = a.height !== null && a.height !== undefined
      ? Number(a.height)
      : (mm?.height !== null && mm?.height !== undefined ? Number(mm.height) : null);
    const list = attachmentsByPost.get(a.post_id) ?? [];
    list.push({
      id: a.id,
      attachmentKind: a.attachment_kind,
      portfolioItemId: a.portfolio_item_id ?? null,
      mediaId: a.media_id ?? null,
      url: a.url ?? null,
      altText: a.alt_text ?? '',
      sortOrder: Number(a.sort_order ?? 0),
      width,
      height,
      aspectRatio: mm?.aspectRatio !== null && mm?.aspectRatio !== undefined ? Number(mm.aspectRatio) : null,
      isGalleryPromoted: Boolean(a.is_gallery_promoted),
      scanStatus,
      processingStatus: mm?.processingStatus ?? null,
      previewDataUrl: a.preview_data_url ?? null,
      blurhash: mm?.blurhash ?? null,
      dominantColor: mm?.dominantColor ?? null,
      focalX: mm?.focalX !== null && mm?.focalX !== undefined ? Number(mm.focalX) : 0,
      focalY: mm?.focalY !== null && mm?.focalY !== undefined ? Number(mm.focalY) : 0,
      mediaKind: mm?.mediaKind ?? null,
      mimeType: mm?.mimeType ?? null,
      extractionStatus: mm?.extractionStatus ?? 'NONE',
      extractedTextPreview: mm?.extractedTextPreview ?? '',
    });
    attachmentsByPost.set(a.post_id, list);
  }

  // 4. Quotes (strictly honoring FEP-044f DETACHED_BY_AUTHOR -> quotedPost: null)
  const quoteByQuotingPost = new Map();
  const quotedAuthorIds = [];
  const { rows: quoteRows } = await client.query(
    `SELECT
       qp.id,
       qp.quoting_post_id,
       qp.quoted_post_id,
       qp.consent_status,
       qp.detached_at,
       qfp.id AS qfp_id,
       qfp.author_id AS q_author_id,
       qfp.body AS qfp_body,
       qfp.content_warning AS qfp_content_warning,
       qfp.created_at AS qfp_created_at,
       qfp.deleted_at AS qfp_deleted_at,
       qpsp.handle AS q_author_handle,
       qpsp.stage_name AS q_author_stage_name
     FROM mf_community.quote_post qp
     LEFT JOIN mf_community.feed_post qfp ON qfp.id = qp.quoted_post_id
     LEFT JOIN mf_profile.public_search_profiles qpsp ON qpsp.account_id = qfp.author_id
     WHERE qp.quoting_post_id = ANY($1::uuid[])
     ORDER BY qp.created_at DESC`,
    [postIds],
  );
  for (const q of quoteRows) {
    if (q.q_author_id) quotedAuthorIds.push(q.q_author_id);
  }
  const allBadgeAccountIds = [...new Set([...authorIds, ...quotedAuthorIds])];
  const botBadgeByAccount = new Map();
  if (allBadgeAccountIds.length > 0) {
    const badgeRes = await client.query(
      'SELECT mf_community.get_bot_badges($1::uuid[]) AS badges',
      [allBadgeAccountIds],
    );
    const badges = Array.isArray(badgeRes?.rows?.[0]?.badges) ? badgeRes.rows[0].badges : [];
    for (const b of badges) {
      if (b?.accountId) botBadgeByAccount.set(b.accountId, b);
    }
  }
  for (const q of quoteRows) {
    if (quoteByQuotingPost.has(q.quoting_post_id)) continue;
    const isDetached = q.consent_status === 'DETACHED_BY_AUTHOR';
    const showQuoted = !isDetached && q.consent_status === 'APPROVED' && q.qfp_id && !q.qfp_deleted_at;
    quoteByQuotingPost.set(q.quoting_post_id, {
      id: q.id,
      quotedPostId: q.quoted_post_id,
      quotedAuthorId: q.q_author_id ?? null,
      consentStatus: q.consent_status,
      detachedAt: q.detached_at ?? null,
      quotedPost: showQuoted
        ? {
            id: q.qfp_id,
            authorId: q.q_author_id ?? null,
            authorHandle: q.q_author_handle ?? null,
            authorStageName: q.q_author_stage_name ?? null,
            authorIsBot: Boolean(q.q_author_id && botBadgeByAccount.has(q.q_author_id)),
            body: q.qfp_body,
            contentWarning: q.qfp_content_warning ?? '',
            createdAt: q.qfp_created_at,
          }
        : null,
    });
  }

  // 5. Threadgates
  const threadgateByPost = new Map();
  const { rows: tgRows } = await client.query(
    `SELECT post_id, reply_scope, allow_quotes, quote_approval_mode, hidden_reply_ids
     FROM mf_community.threadgate_policy
     WHERE post_id = ANY($1::uuid[])`,
    [postIds],
  );
  for (const tg of tgRows) {
    threadgateByPost.set(tg.post_id, {
      replyScope: tg.reply_scope,
      allowQuotes: Boolean(tg.allow_quotes),
      quoteApprovalMode: tg.quote_approval_mode,
      hiddenReplyIds: Array.isArray(tg.hidden_reply_ids) ? tg.hidden_reply_ids : [],
    });
  }

  // 6. Polls (linked via feed_post.poll_id or creative_poll.post_id)
  const { rows: linkedPolls } = await client.query(
    'SELECT id, post_id FROM mf_community.creative_poll WHERE post_id = ANY($1::uuid[])',
    [postIds],
  );
  const pollIdByPost = new Map();
  for (const row of postRows) {
    if (row.poll_id) pollIdByPost.set(row.id, row.poll_id);
  }
  for (const lp of linkedPolls) {
    if (lp.post_id && !pollIdByPost.has(lp.post_id)) {
      pollIdByPost.set(lp.post_id, lp.id);
    }
    if (lp.id && !pollIds.includes(lp.id)) {
      pollIds.push(lp.id);
    }
  }
  const pollSummaryById = new Map();
  if (pollIds.length > 0) {
    const { rows: pollRows } = await client.query(
      'SELECT pid AS poll_id, mf_community.get_poll_summary(pid) AS summary FROM pg_catalog.unnest($1::uuid[]) AS pid',
      [pollIds],
    );
    for (const pr of pollRows) {
      if (pr.summary) pollSummaryById.set(pr.poll_id, pr.summary);
    }
  }

  // 7. CustomFilters evaluation if requested
  const filters = Array.isArray(customFilters) ? customFilters : [];

  const hydrated = [];
  for (const row of postRows) {
    const profile = profilesByAuthor.get(row.author_id);
    const pollId = pollIdByPost.get(row.id) ?? null;
    const postObj = {
      id: row.id,
      authorId: row.author_id,
      authorHandle: profile?.handle ?? null,
      authorStageName: profile?.stage_name ?? null,
      authorIsBot: botBadgeByAccount.has(row.author_id),
      subcommunityId: row.subcommunity_id ?? null,
      postKind: row.post_kind,
      title: row.title ?? '',
      body: row.body,
      visibility: row.visibility,
      contentWarning: row.content_warning ?? '',
      language: row.language ?? 'en',
      replyToPostId: row.reply_to_post_id ?? null,
      rootPostId: row.root_post_id ?? null,
      threadPosition: Number(row.thread_position ?? 0),
      tags: Array.isArray(row.tags) ? row.tags : [],
      hashtags: Array.isArray(row.hashtags) ? row.hashtags : [],
      mentionAccountIds: Array.isArray(row.mention_account_ids) ? row.mention_account_ids : [],
      sourceAttribution: row.source_attribution ?? null,
      moderationState: row.moderation_state,
      likeCount: Number(row.like_count ?? 0),
      repostCount: Number(row.repost_count ?? 0),
      quoteCount: Number(row.quote_count ?? 0),
      replyCount: Number(row.reply_count ?? 0),
      revision: Number(row.revision ?? 1),
      editedAt: row.edited_at ?? null,
      deletedAt: row.deleted_at ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at ?? row.created_at,
      viewerLiked: likedSet.has(row.id),
      viewerReposted: repostedSet.has(row.id),
      viewerBookmarked: bookmarkedSet.has(row.id),
      attachments: attachmentsByPost.get(row.id) ?? [],
      quote: quoteByQuotingPost.get(row.id) ?? null,
      threadgate: threadgateByPost.get(row.id) ?? null,
      poll: pollId ? (pollSummaryById.get(pollId) ?? null) : null,
    };

    if (filters.length > 0) {
      const hay = `${postObj.title}\n${postObj.body}\n${postObj.contentWarning}`;
      const match = evaluateCustomFilters(hay, filters, 'feed', Date.now(), {
        statusId: postObj.id,
        quotedPostId: postObj.quote?.quotedPostId ?? null,
      });
      if (match.action === 'hide') {
        continue;
      }
      if (match.action === 'warn' || match.action === 'blur') {
        postObj.filterMatch = { action: match.action, matched: match.matched };
      }
    }

    hydrated.push(postObj);
  }

  return hydrated;
}

function formatQuoteRecord(q) {
  const isDetached = q.consent_status === 'DETACHED_BY_AUTHOR';
  const showQuoted = !isDetached && q.qfp_id && !q.qfp_deleted_at;
  return {
    id: q.id,
    quotingPostId: q.quoting_post_id,
    quotedPostId: q.quoted_post_id,
    authorId: q.author_id,
    consentStatus: q.consent_status,
    detachedAt: q.detached_at ?? null,
    createdAt: q.created_at,
    quotingPost: q.quoting_id && !q.quoting_deleted_at
      ? {
          id: q.quoting_id,
          authorHandle: q.quoting_author_handle ?? null,
          authorStageName: q.quoting_author_stage_name ?? null,
          body: q.quoting_body,
          contentWarning: q.quoting_content_warning ?? '',
          createdAt: q.quoting_created_at,
        }
      : null,
    quotedPost: showQuoted
      ? {
          id: q.qfp_id,
          authorHandle: q.q_author_handle ?? null,
          authorStageName: q.q_author_stage_name ?? null,
          body: q.qfp_body,
          contentWarning: q.qfp_content_warning ?? '',
          createdAt: q.qfp_created_at,
        }
      : null,
  };
}

function formatThreadgateRecord(tg) {
  return {
    postId: tg.post_id,
    ownerId: tg.owner_id,
    replyScope: tg.reply_scope,
    allowQuotes: Boolean(tg.allow_quotes),
    quoteApprovalMode: tg.quote_approval_mode,
    hiddenReplyIds: Array.isArray(tg.hidden_reply_ids) ? tg.hidden_reply_ids : [],
    updatedAt: tg.updated_at,
  };
}

async function createPollRow(client, actorId, pollInput, postId = null) {
  const validated = validatePollV2(pollInput);
  const { rows: [created] } = await client.query(
    `INSERT INTO mf_community.creative_poll
       (creator_id, post_id, question, options, poll_type, scale_min, scale_max, max_choices, allow_skip, closes_at, is_financial_offering)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, false)
     RETURNING *`,
    [
      actorId,
      postId,
      validated.question,
      validated.options,
      validated.pollType,
      validated.scaleMin,
      validated.scaleMax,
      validated.maxChoices,
      validated.allowSkip,
      validated.closesAt,
    ],
  );
  return created;
}

async function checkCanReplyToPost(client, { actorId, anchorRow, rootRow, anchorPolicy, rootPolicy }) {
  if (!actorId) return false;
  const checkOne = async (targetPost, policy) => {
    if (!policy) return true;
    const isFollower = policy.reply_scope === 'FOLLOWERS'
      ? Boolean((await client.query(
          'SELECT 1 FROM mf_community.follow_edge WHERE follower_id = $1 AND target_id = $2 LIMIT 1',
          [actorId, policy.owner_id],
        )).rows.length)
      : false;
    const mentions = Array.isArray(targetPost?.mention_account_ids) ? targetPost.mention_account_ids : [];
    const isMentioned = mentions.includes(actorId);
    return evaluateThreadgate({
      policy,
      actorId,
      ownerId: policy.owner_id,
      isFollower,
      isMentioned,
    }).allowed;
  };

  if (!(await checkOne(anchorRow, anchorPolicy))) return false;
  if (rootRow && rootRow.id !== anchorRow.id) {
    if (!(await checkOne(rootRow, rootPolicy))) return false;
  }
  return true;
}

export async function postgresFeed(
  pool,
  { route, method, body = {}, token, params = new URLSearchParams() } = {},
) {
  if (!M4_FEED_ROUTES.has(route)) {
    return [404, { error: 'NOT_FOUND' }];
  }
  if (!pool) {
    return [503, { error: 'COMMUNITY_UNAVAILABLE' }];
  }

  const normalizedMethod = (method || 'GET').toUpperCase();
  const searchParams = normalizeSearchParams(params);
  const isOptionalAuth = OPTIONAL_AUTH_ROUTES.has(route);

  if (!token && !isOptionalAuth) {
    return [401, { error: 'UNAUTHORIZED' }];
  }
  if (token && !/^[A-Za-z0-9_-]+$/.test(token)) {
    return [401, { error: 'UNAUTHORIZED' }];
  }

  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '3s'");

    let actorId = null;
    if (token) {
      const bearerHash = digest(token);
      await client.query("SELECT pg_catalog.set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
      const { rows: [actorRow] } = await client.query(
        'SELECT mf_engagements.require_active_actor($1) AS account_id',
        [bearerHash],
      );
      actorId = actorRow?.account_id ?? null;
      if (!actorId) throw new FeedValidationError(401, 'UNAUTHORIZED');
      await client.query("SELECT pg_catalog.set_config('manfund.account_id', $1, true)", [actorId]);
    } else {
      await client.query("SELECT pg_catalog.set_config('manfund.account_id', '', true)");
    }

    const result = await dispatchFeedRoute(client, {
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

async function dispatchFeedRoute(client, { actorId, route, method, body, params }) {
  // ── 1. Timeline ─────────────────────────────────────────────────────────────
  if (route === 'feed/timeline' && method === 'GET') {
    const tab = String(params.get('tab') || 'all').trim().toLowerCase();
    if (!['all', 'following', 'tag', 'saved'].includes(tab)) {
      throw new FeedValidationError(400, 'INVALID_TAB');
    }
    if (tab === 'saved' && !actorId) {
      throw new FeedValidationError(401, 'UNAUTHORIZED');
    }

    const rawTag = params.get('tag');
    const cleanTag = rawTag ? String(rawTag).trim().replace(/^#/, '').toLowerCase() : null;
    const rawAuthorHandle = params.get('authorHandle');
    const cleanAuthorHandle = rawAuthorHandle ? String(rawAuthorHandle).trim().replace(/^@/, '').toLowerCase() : null;
    const rawSubcommunityId = params.get('subcommunityId');
    let subcommunityId = rawSubcommunityId ? asUuid(rawSubcommunityId, 'subcommunity_id') : null;
    const rawSubcommunitySlug = params.get('subcommunitySlug');
    if (!subcommunityId && rawSubcommunitySlug) {
      const cleanSlug = String(rawSubcommunitySlug).trim().toLowerCase();
      const { rows: [scRow] } = await client.query(
        'SELECT id FROM mf_community.subcommunity WHERE slug = $1',
        [cleanSlug],
      );
      if (!scRow?.id) {
        return [200, { posts: [], nextCursor: null }];
      }
      subcommunityId = scRow.id;
    }

    const rawLimit = params.get('limit');
    const parsedLimit = rawLimit !== null ? parseStrictInt(rawLimit, 'INVALID_LIMIT') : 20;
    if (parsedLimit < 1 || parsedLimit > 50) {
      throw new FeedValidationError(400, 'INVALID_LIMIT');
    }
    const limit = parsedLimit;

    let cursorTs = null;
    let cursorId = null;
    const rawCursor = params.get('cursor');
    if (rawCursor) {
      const parts = rawCursor.split('|');
      const rawTs = String(parts[0] || '').trim();
      const ms = Date.parse(rawTs);
      if (!rawTs || !Number.isFinite(ms)) {
        throw new FeedValidationError(400, 'INVALID_CURSOR');
      }
      cursorTs = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(rawTs)
        ? rawTs
        : new Date(ms).toISOString();
      if (parts[1]) {
        cursorId = asUuid(parts[1], 'cursor');
      }
    }

    if (tab === 'following' && !actorId) {
      return [200, { posts: [], nextCursor: null }];
    }

    const conditions = ['fp.deleted_at IS NULL'];
    const values = [];
    const pushParam = v => {
      values.push(v);
      return `$${values.length}`;
    };

    if (actorId) {
      const pActor = pushParam(actorId);
      conditions.push(`NOT EXISTS (
        SELECT 1 FROM mf_governance.mod_list ml
        WHERE ml.owner_id = ${pActor}
          AND ml.purpose IN ('block', 'mute')
          AND fp.author_id = ANY(ml.member_account_ids)
      )`);
      conditions.push(`NOT EXISTS (
        SELECT 1 FROM mf_governance.thread_mute tm
        WHERE tm.account_id = ${pActor}
          AND tm.root_post_id = COALESCE(fp.root_post_id, fp.id)
      )`);
    }

    if (tab === 'all' || tab === 'tag') {
      conditions.push("fp.visibility NOT IN ('UNLISTED', 'DRAFT')");
    } else if (tab === 'following') {
      const pActor = pushParam(actorId);
      conditions.push("fp.visibility NOT IN ('UNLISTED', 'DRAFT')");
      conditions.push(`EXISTS (SELECT 1 FROM mf_community.follow_edge fe WHERE fe.follower_id = ${pActor} AND fe.target_id = fp.author_id)`);
    } else if (tab === 'saved') {
      const pActor = pushParam(actorId);
      conditions.push(`EXISTS (SELECT 1 FROM mf_community.saved_item si WHERE si.account_id = ${pActor} AND si.post_id = fp.id)`);
    }

    if (cleanTag) {
      const pTag = pushParam(cleanTag);
      conditions.push(`(${pTag} = ANY(fp.hashtags) OR ${pTag} = ANY(fp.tags))`);
    }

    if (subcommunityId) {
      const pSubcomm = pushParam(subcommunityId);
      conditions.push(`fp.subcommunity_id = ${pSubcomm}`);
    }

    let authorJoin = '';
    if (cleanAuthorHandle) {
      const pHandle = pushParam(cleanAuthorHandle);
      authorJoin = 'JOIN mf_profile.public_search_profiles apsp ON apsp.account_id = fp.author_id';
      conditions.push(`lower(apsp.handle) = ${pHandle}`);
    }

    if (cursorTs) {
      const pTs = pushParam(cursorTs);
      if (cursorId) {
        const pId = pushParam(cursorId);
        conditions.push(`(fp.created_at, fp.id) < (${pTs}::timestamptz, ${pId}::uuid)`);
      } else {
        conditions.push(`fp.created_at < ${pTs}::timestamptz`);
      }
    }

    const pFetchLimit = pushParam(limit + 1);
    const { rows } = await client.query(
      `SELECT fp.*,
              to_char(fp.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts
       FROM mf_community.feed_post fp
       ${authorJoin}
       WHERE ${conditions.join(' AND ')}
       ORDER BY fp.created_at DESC, fp.id DESC
       LIMIT ${pFetchLimit}`,
      values,
    );

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const customFilters = await loadActiveCustomFilters(client, actorId);
    const posts = await hydratePosts(client, sliced, actorId, customFilters);
    const nextCursor = hasMore && sliced.length > 0
      ? `${sliced[sliced.length - 1].cursor_ts ?? new Date(sliced[sliced.length - 1].created_at).toISOString()}|${sliced[sliced.length - 1].id}`
      : null;

    return [200, { posts, nextCursor }];
  }

  // ── 2. Thread / Single Post ─────────────────────────────────────────────────
  if (route === 'feed/post' && method === 'GET') {
    const postId = asUuid(params.get('postId'), 'post_id');
    const includeParents = params.get('includeParents') !== '0' && params.get('includeParents') !== 'false';

    const { rows: [anchorRow] } = await client.query(
      'SELECT * FROM mf_community.feed_post WHERE id = $1 AND deleted_at IS NULL',
      [postId],
    );
    if (!anchorRow) {
      throw new FeedValidationError(404, 'POST_NOT_FOUND');
    }

    const parentRows = [];
    if (includeParents && anchorRow.reply_to_post_id) {
      const { rows: ancRows } = await client.query(
        `WITH RECURSIVE anc AS (
           SELECT fp.*, 1 AS depth
           FROM mf_community.feed_post fp
           WHERE fp.id = $1 AND fp.deleted_at IS NULL
           UNION ALL
           SELECT parent.*, anc.depth + 1
           FROM mf_community.feed_post parent
           JOIN anc ON parent.id = anc.reply_to_post_id
           WHERE parent.deleted_at IS NULL AND anc.depth < 50
         )
         SELECT * FROM anc ORDER BY depth DESC`,
        [anchorRow.reply_to_post_id],
      );
      parentRows.push(...ancRows);
    }

    const rootId = anchorRow.root_post_id ?? anchorRow.id;
    const { rows: tgPolicies } = await client.query(
      'SELECT * FROM mf_community.threadgate_policy WHERE post_id = ANY($1::uuid[])',
      [[anchorRow.id, rootId]],
    );
    const anchorPolicy = tgPolicies.find(p => p.post_id === anchorRow.id) ?? null;
    const rootPolicy = tgPolicies.find(p => p.post_id === rootId) ?? null;
    const hiddenSet = new Set([
      ...(Array.isArray(anchorPolicy?.hidden_reply_ids) ? anchorPolicy.hidden_reply_ids : []),
      ...(Array.isArray(rootPolicy?.hidden_reply_ids) ? rootPolicy.hidden_reply_ids : []),
    ]);

    const { rows: rawReplies } = anchorRow.id === rootId
      ? await client.query(
          `SELECT *
           FROM mf_community.feed_post
           WHERE deleted_at IS NULL
             AND id <> $1
             AND (reply_to_post_id = $1 OR root_post_id = $2)
           ORDER BY thread_position ASC, created_at ASC, id ASC
           LIMIT 200`,
          [anchorRow.id, rootId],
        )
      : await client.query(
          `WITH RECURSIVE desc_tree AS (
             SELECT fp.*, 1 AS depth
             FROM mf_community.feed_post fp
             WHERE fp.reply_to_post_id = $1
               AND fp.deleted_at IS NULL
             UNION ALL
             SELECT child.*, d.depth + 1
             FROM mf_community.feed_post child
             JOIN desc_tree d ON child.reply_to_post_id = d.id
             WHERE child.deleted_at IS NULL
               AND d.depth < 50
           )
           SELECT *
           FROM desc_tree
           ORDER BY thread_position ASC, created_at ASC, id ASC
           LIMIT 200`,
          [anchorRow.id],
        );
    const visibleReplies = rawReplies.filter(r => !hiddenSet.has(r.id) || r.author_id === actorId);

    const customFilters = await loadActiveCustomFilters(client, actorId);
    const hydratedAll = await hydratePosts(client, [anchorRow, ...parentRows, ...visibleReplies], actorId, customFilters);
    const hydratedById = new Map(hydratedAll.map(p => [p.id, p]));

    const anchor = hydratedById.get(anchorRow.id);
    if (!anchor) {
      throw new FeedValidationError(404, 'POST_NOT_FOUND');
    }
    const parents = parentRows.map(r => hydratedById.get(r.id)).filter(Boolean);
    const replies = visibleReplies.map(r => hydratedById.get(r.id)).filter(Boolean);

    const { rows: [revCountRow] } = await client.query(
      'SELECT count(*)::int AS cnt FROM mf_community.feed_post_revision WHERE post_id = $1',
      [anchorRow.id],
    );
    const revisionsCount = Math.max(Number(revCountRow?.cnt ?? 0), Number(anchorRow.revision ?? 1));

    let rootRow = parentRows.find(r => r.id === rootId) ?? (rootId === anchorRow.id ? anchorRow : null);
    if (!rootRow && rootId !== anchorRow.id) {
      const { rows: [fetchedRoot] } = await client.query(
        'SELECT * FROM mf_community.feed_post WHERE id = $1 AND deleted_at IS NULL',
        [rootId],
      );
      rootRow = fetchedRoot ?? null;
    }
    const canReply = await checkCanReplyToPost(client, {
      actorId,
      anchorRow,
      rootRow,
      anchorPolicy,
      rootPolicy,
    });

    return [200, {
      anchor,
      parents,
      replies,
      threadgate: anchor.threadgate ?? null,
      poll: anchor.poll ?? null,
      revisionsCount,
      canReply,
    }];
  }

  // ── 3. Create Post or Atomic Thread ─────────────────────────────────────────
  if (route === 'feed/posts/create' && method === 'POST') {
    const rawItems = Array.isArray(body.posts) ? body.posts : [body];
    if (rawItems.length < 1 || rawItems.length > 10) {
      throw new FeedValidationError(400, 'INVALID_THREAD_POSTS');
    }

    const topReplyToId = body.replyToPostId ? asUuid(body.replyToPostId, 'reply_to_post_id') : null;
    const topQuotedPostId = body.quotedPostId ? asUuid(body.quotedPostId, 'quoted_post_id') : null;

    let initialParent = null;
    if (topReplyToId) {
      const { rows: [pRow] } = await client.query(
        'SELECT id, author_id, root_post_id, thread_position, deleted_at FROM mf_community.feed_post WHERE id = $1',
        [topReplyToId],
      );
      if (!pRow || pRow.deleted_at) {
        throw new FeedValidationError(404, 'POST_NOT_FOUND');
      }
      initialParent = pRow;
    }

    const createdRows = [];
    let prevPost = initialParent;
    let threadRootId = initialParent ? (initialParent.root_post_id ?? initialParent.id) : null;

    for (let i = 0; i < rawItems.length; i += 1) {
      const item = rawItems[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new FeedValidationError(400, 'INVALID_POST');
      }

      const itemReplyTo = i === 0
        ? (item.replyToPostId ? asUuid(item.replyToPostId, 'reply_to_post_id') : topReplyToId)
        : prevPost.id;

      if (i === 0 && itemReplyTo && itemReplyTo !== topReplyToId) {
        const { rows: [pRow] } = await client.query(
          'SELECT id, author_id, root_post_id, thread_position, deleted_at FROM mf_community.feed_post WHERE id = $1',
          [itemReplyTo],
        );
        if (!pRow || pRow.deleted_at) {
          throw new FeedValidationError(404, 'POST_NOT_FOUND');
        }
        prevPost = pRow;
        threadRootId = pRow.root_post_id ?? pRow.id;
      }

      const mergedInput = {
        postKind: item.postKind ?? body.postKind ?? (rawItems.length > 1 ? 'THREAD' : 'UPDATE'),
        title: item.title ?? body.title,
        body: item.body,
        visibility: item.visibility ?? body.visibility ?? 'PUBLIC',
        contentWarning: item.contentWarning ?? body.contentWarning,
        language: item.language ?? body.language,
        tags: item.tags ?? body.tags,
        sourceAttribution: item.sourceAttribution ?? body.sourceAttribution,
      };
      const v = validateFeedPostInput(mergedInput);
      const attachments = validateAttachmentsInput(item.attachments ?? (i === 0 ? body.attachments : undefined));
      const pollInput = item.poll ?? (i === 0 ? body.poll : undefined);

      const mentionIds = await resolveMentionAccountIds(client, v.mentionHandles, item.mentionAccountIds);
      const modState = v.postKind === 'NEWS_SUBMISSION' ? 'PENDING_EDITORIAL' : 'VISIBLE';

      let pollRow = null;
      if (pollInput) {
        pollRow = await createPollRow(client, actorId, pollInput, null);
      }

      const replyToId = itemReplyTo ?? null;
      const rootPostId = replyToId ? threadRootId : null;
      const threadPos = replyToId ? Number(prevPost?.thread_position ?? 0) + 1 : 0;

      const rawItemSubcommId = item.subcommunityId ?? (i === 0 ? body.subcommunityId : undefined);
      let subcommunityId = rawItemSubcommId ? asUuid(rawItemSubcommId, 'subcommunity_id') : null;
      const rawItemSubcommSlug = item.subcommunitySlug ?? (i === 0 ? body.subcommunitySlug : undefined);
      if (!subcommunityId && rawItemSubcommSlug) {
        const cleanSlug = String(rawItemSubcommSlug).trim().toLowerCase();
        const { rows: [scRow] } = await client.query(
          'SELECT id FROM mf_community.subcommunity WHERE slug = $1',
          [cleanSlug],
        );
        if (!scRow?.id) {
          throw new FeedValidationError(404, 'SPACE_NOT_FOUND');
        }
        subcommunityId = scRow.id;
      }

      const { rows: [created] } = await client.query(
        `INSERT INTO mf_community.feed_post
           (author_id, post_kind, title, body, visibility, content_warning, language,
            reply_to_post_id, root_post_id, thread_position, tags, hashtags,
            mention_account_ids, source_attribution, moderation_state, poll_id, subcommunity_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
         RETURNING *`,
        [
          actorId,
          v.postKind,
          v.title,
          v.body,
          v.visibility,
          v.contentWarning,
          v.language,
          replyToId,
          rootPostId,
          threadPos,
          v.tags,
          v.hashtags,
          mentionIds,
          v.sourceAttribution,
          modState,
          pollRow?.id ?? null,
          subcommunityId,
        ],
      );

      if (pollRow) {
        await client.query(
          'UPDATE mf_community.creative_poll SET post_id = $1 WHERE id = $2',
          [created.id, pollRow.id],
        );
      }

      const altTextsJson = attachments.map(a => ({ sortOrder: a.sortOrder, altText: a.altText }));
      await client.query(
        `INSERT INTO mf_community.feed_post_revision
           (post_id, revision, editor_id, title, body, content_warning, language, alt_texts_json)
         VALUES ($1, 1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [created.id, actorId, v.title, v.body, v.contentWarning, v.language, JSON.stringify(altTextsJson)],
      );

      const mediaIds = [...new Set(attachments.map(a => a.mediaId).filter(Boolean))];
      if (mediaIds.length > 0) {
        const { rows: attachableRows } = await client.query(
          'SELECT id, mf_uploads.assert_media_attachable(id) AS media FROM pg_catalog.unnest($1::uuid[]) AS id',
          [mediaIds],
        );
        const mediaById = new Map(attachableRows.map(r => [r.id, r.media]));
        for (const att of attachments) {
          if (!att.mediaId) continue;
          const meta = mediaById.get(att.mediaId);
          if (att.width === null && meta?.width !== null && meta?.width !== undefined) {
            att.width = Number(meta.width);
          }
          if (att.height === null && meta?.height !== null && meta?.height !== undefined) {
            att.height = Number(meta.height);
          }
        }
      }

      if (attachments.length > 0) {
        await client.query(
          `INSERT INTO mf_community.feed_post_attachment
             (post_id, author_id, portfolio_item_id, media_id, attachment_kind, url, alt_text, sort_order, width, height, is_gallery_promoted)
           SELECT $1, $2, u.portfolio_item_id, u.media_id, u.attachment_kind, u.url, u.alt_text, u.sort_order, u.width, u.height, u.is_gallery_promoted
           FROM unnest(
             $3::uuid[], $4::uuid[], $5::text[], $6::text[], $7::text[], $8::int[], $9::int[], $10::int[], $11::boolean[]
           ) AS u(portfolio_item_id, media_id, attachment_kind, url, alt_text, sort_order, width, height, is_gallery_promoted)`,
          [
            created.id,
            actorId,
            attachments.map(a => a.portfolioItemId ?? null),
            attachments.map(a => a.mediaId ?? null),
            attachments.map(a => a.attachmentKind),
            attachments.map(a => a.url ?? null),
            attachments.map(a => a.altText ?? ''),
            attachments.map(a => a.sortOrder),
            attachments.map(a => a.width ?? null),
            attachments.map(a => a.height ?? null),
            attachments.map(a => Boolean(a.isGalleryPromoted)),
          ],
        );
      }

      const itemThreadgate = item.threadgate ?? (i === 0 ? body.threadgate : undefined);
      if (itemThreadgate && typeof itemThreadgate === 'object') {
        const replyScope = String(itemThreadgate.replyScope ?? 'EVERYONE').trim().toUpperCase();
        if (!VALID_REPLY_SCOPES.has(replyScope)) {
          throw new FeedValidationError(400, 'INVALID_REPLY_SCOPE');
        }
        let quoteMode = itemThreadgate.quoteApprovalMode
          ? String(itemThreadgate.quoteApprovalMode).trim().toUpperCase()
          : 'AUTO';
        if (!VALID_QUOTE_MODES.has(quoteMode)) {
          throw new FeedValidationError(400, 'INVALID_QUOTE_APPROVAL_MODE');
        }
        let allowQuotes = itemThreadgate.allowQuotes !== false;
        if (!allowQuotes) quoteMode = 'NONE';
        else if (quoteMode === 'NONE') allowQuotes = false;

        const hiddenIds = Array.isArray(itemThreadgate.hiddenReplyIds)
          ? itemThreadgate.hiddenReplyIds.map(id => asUuid(id, 'hidden_reply_id')).slice(0, 100)
          : [];

        await client.query(
          `INSERT INTO mf_community.threadgate_policy
             (post_id, owner_id, reply_scope, allow_quotes, quote_approval_mode, hidden_reply_ids)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [created.id, actorId, replyScope, allowQuotes, quoteMode, hiddenIds],
        );
      }

      const itemQuotedId = item.quotedPostId
        ? asUuid(item.quotedPostId, 'quoted_post_id')
        : (i === 0 ? topQuotedPostId : null);
      if (itemQuotedId) {
        const { rows: [quotedRow] } = await client.query(
          'SELECT id, deleted_at FROM mf_community.feed_post WHERE id = $1',
          [itemQuotedId],
        );
        if (!quotedRow || quotedRow.deleted_at) {
          throw new FeedValidationError(404, 'POST_NOT_FOUND');
        }
        await client.query(
          `INSERT INTO mf_community.quote_post (quoting_post_id, quoted_post_id, author_id, consent_status)
           VALUES ($1, $2, $3, 'APPROVED')`,
          [created.id, itemQuotedId, actorId],
        );
      }

      createdRows.push(created);
      prevPost = created;
      if (!threadRootId) {
        threadRootId = created.root_post_id ?? created.id;
      }
    }

    const hydrated = await hydratePosts(client, createdRows, actorId);
    return [201, { post: hydrated[0], posts: hydrated }];
  }

  // ── 4. Edit Post (with immutable revision ledger) ───────────────────────────
  if (route === 'feed/posts/edit' && method === 'POST') {
    const postId = asUuid(body.postId, 'post_id');
    const { rows: [existing] } = await client.query(
      'SELECT * FROM mf_community.feed_post WHERE id = $1 FOR UPDATE',
      [postId],
    );
    if (!existing || existing.deleted_at) {
      throw new FeedValidationError(404, 'POST_NOT_FOUND');
    }
    if (existing.author_id !== actorId) {
      throw new FeedValidationError(403, 'FORBIDDEN');
    }

    const v = validateFeedPostInput({
      postKind: existing.post_kind,
      title: body.title !== undefined ? body.title : existing.title,
      body: body.body,
      visibility: existing.visibility,
      contentWarning: body.contentWarning !== undefined ? body.contentWarning : existing.content_warning,
      language: body.language !== undefined ? body.language : existing.language,
      tags: existing.tags,
      sourceAttribution: existing.source_attribution,
    });

    // Backfill revision 1 if editing a legacy pre-0052 post
    await client.query(
      `INSERT INTO mf_community.feed_post_revision
         (post_id, revision, editor_id, title, body, content_warning, language, alt_texts_json, edited_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, '[]'::jsonb, $8)
       ON CONFLICT (post_id, revision) DO NOTHING`,
      [
        existing.id,
        existing.revision,
        existing.author_id,
        existing.title ?? '',
        existing.body,
        existing.content_warning ?? '',
        existing.language ?? 'en',
        existing.edited_at ?? existing.created_at,
      ],
    );

    if (Array.isArray(body.altTexts)) {
      const byIdUpdates = new Map();
      const byOrderUpdates = new Map();
      for (const entry of body.altTexts) {
        if (!entry || typeof entry !== 'object') continue;
        const nextAlt = String(entry.altText ?? '').trim();
        if (nextAlt.length > 2000) {
          throw new FeedValidationError(400, 'INVALID_ATTACHMENT_ALT_TEXT');
        }
        if (entry.attachmentId) {
          const attId = asUuid(entry.attachmentId, 'attachment_id');
          byIdUpdates.set(attId, nextAlt);
        } else if (entry.sortOrder !== undefined && entry.sortOrder !== null) {
          const cleanOrder = parseStrictInt(entry.sortOrder, 'INVALID_ATTACHMENT_ORDER');
          byOrderUpdates.set(cleanOrder, nextAlt);
        }
      }
      if (byIdUpdates.size > 0) {
        await client.query(
          `UPDATE mf_community.feed_post_attachment AS fpa
           SET alt_text = u.alt_text
           FROM unnest($1::uuid[], $2::text[]) AS u(id, alt_text)
           WHERE fpa.id = u.id AND fpa.post_id = $3 AND fpa.author_id = $4`,
          [[...byIdUpdates.keys()], [...byIdUpdates.values()], postId, actorId],
        );
      }
      if (byOrderUpdates.size > 0) {
        await client.query(
          `UPDATE mf_community.feed_post_attachment AS fpa
           SET alt_text = u.alt_text
           FROM unnest($1::int[], $2::text[]) AS u(sort_order, alt_text)
           WHERE fpa.post_id = $3 AND fpa.sort_order = u.sort_order AND fpa.author_id = $4`,
          [[...byOrderUpdates.keys()], [...byOrderUpdates.values()], postId, actorId],
        );
      }
    }

    const mentionIds = await resolveMentionAccountIds(client, v.mentionHandles, existing.mention_account_ids);
    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.feed_post
       SET title = $2,
           body = $3,
           content_warning = $4,
           language = $5,
           hashtags = $6,
           mention_account_ids = $7,
           revision = revision + 1,
           edited_at = pg_catalog.clock_timestamp(),
           updated_at = pg_catalog.clock_timestamp()
       WHERE id = $1
       RETURNING *`,
      [postId, v.title, v.body, v.contentWarning, v.language, v.hashtags, mentionIds],
    );

    const { rows: currentAtts } = await client.query(
      'SELECT sort_order, alt_text FROM mf_community.feed_post_attachment WHERE post_id = $1 ORDER BY sort_order ASC',
      [postId],
    );
    const altTextsJson = currentAtts.map(a => ({ sortOrder: a.sort_order, altText: a.alt_text }));

    await client.query(
      `INSERT INTO mf_community.feed_post_revision
         (post_id, revision, editor_id, title, body, content_warning, language, alt_texts_json)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
      [postId, updated.revision, actorId, v.title, v.body, v.contentWarning, v.language, JSON.stringify(altTextsJson)],
    );

    const [post] = await hydratePosts(client, [updated], actorId);
    return [200, { post }];
  }

  // ── 5. Post Revisions ───────────────────────────────────────────────────────
  if (route === 'feed/posts/revisions' && method === 'GET') {
    const postId = asUuid(params.get('postId'), 'post_id');
    const { rows: [post] } = await client.query(
      'SELECT id FROM mf_community.feed_post WHERE id = $1 AND deleted_at IS NULL',
      [postId],
    );
    if (!post) {
      throw new FeedValidationError(404, 'POST_NOT_FOUND');
    }
    const { rows } = await client.query(
      `SELECT id, post_id, revision, editor_id, title, body, content_warning, language, alt_texts_json, edited_at
       FROM mf_community.feed_post_revision
       WHERE post_id = $1
       ORDER BY revision DESC`,
      [postId],
    );
    return [200, {
      postId,
      revisions: rows.map(r => ({
        id: r.id,
        postId: r.post_id,
        revision: Number(r.revision),
        editorId: r.editor_id,
        title: r.title ?? '',
        body: r.body,
        contentWarning: r.content_warning ?? '',
        language: r.language ?? 'en',
        altTexts: Array.isArray(r.alt_texts_json) ? r.alt_texts_json : [],
        editedAt: r.edited_at,
      })),
    }];
  }

  // ── 6. Soft-Delete Post (preserves saved_item tombstones) ──────────────────
  if (route === 'feed/posts/delete' && method === 'POST') {
    const postId = asUuid(body.postId, 'post_id');
    const { rows: [res] } = await client.query(
      'SELECT mf_community.soft_delete_feed_post($1) AS deleted',
      [postId],
    );
    if (!res?.deleted) {
      throw new FeedValidationError(404, 'POST_NOT_FOUND');
    }
    return [200, { deleted: true, postId }];
  }

  // ── 7. Threadgate Upsert ────────────────────────────────────────────────────
  if (route === 'feed/threadgate' && method === 'POST') {
    const postId = asUuid(body.postId, 'post_id');
    const replyScope = String(body.replyScope ?? 'EVERYONE').trim().toUpperCase();
    if (!VALID_REPLY_SCOPES.has(replyScope)) {
      throw new FeedValidationError(400, 'INVALID_REPLY_SCOPE');
    }
    let quoteApprovalMode = body.quoteApprovalMode
      ? String(body.quoteApprovalMode).trim().toUpperCase()
      : 'AUTO';
    if (!VALID_QUOTE_MODES.has(quoteApprovalMode)) {
      throw new FeedValidationError(400, 'INVALID_QUOTE_APPROVAL_MODE');
    }
    let allowQuotes = body.allowQuotes === undefined ? true : Boolean(body.allowQuotes);
    if (!allowQuotes) quoteApprovalMode = 'NONE';
    else if (quoteApprovalMode === 'NONE') allowQuotes = false;

    const hiddenReplyIds = Array.isArray(body.hiddenReplyIds)
      ? [...new Set(body.hiddenReplyIds.map(id => asUuid(id, 'hidden_reply_id')))].slice(0, 100)
      : [];

    const { rows: [post] } = await client.query(
      'SELECT id, author_id, deleted_at FROM mf_community.feed_post WHERE id = $1 FOR UPDATE',
      [postId],
    );
    if (!post || post.deleted_at) {
      throw new FeedValidationError(404, 'POST_NOT_FOUND');
    }
    if (post.author_id !== actorId) {
      throw new FeedValidationError(403, 'FORBIDDEN');
    }

    const { rows: [tg] } = await client.query(
      `INSERT INTO mf_community.threadgate_policy
         (post_id, owner_id, reply_scope, allow_quotes, quote_approval_mode, hidden_reply_ids, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, pg_catalog.clock_timestamp())
       ON CONFLICT (post_id) DO UPDATE
       SET reply_scope = EXCLUDED.reply_scope,
           allow_quotes = EXCLUDED.allow_quotes,
           quote_approval_mode = EXCLUDED.quote_approval_mode,
           hidden_reply_ids = EXCLUDED.hidden_reply_ids,
           updated_at = pg_catalog.clock_timestamp()
       RETURNING *`,
      [postId, actorId, replyScope, allowQuotes, quoteApprovalMode, hiddenReplyIds],
    );

    return [200, { threadgate: formatThreadgateRecord(tg) }];
  }

  // ── 8. Quotes List ──────────────────────────────────────────────────────────
  if (route === 'feed/quotes' && method === 'GET') {
    const scope = params.get('scope');
    if (scope === 'received_pending') {
      if (!actorId) throw new FeedValidationError(401, 'UNAUTHORIZED');
      const { rows } = await client.query(
        `SELECT
           qp.id, qp.quoting_post_id, qp.quoted_post_id, qp.author_id, qp.consent_status, qp.detached_at, qp.created_at,
           quoting.id AS quoting_id, quoting.body AS quoting_body, quoting.content_warning AS quoting_content_warning,
           quoting.created_at AS quoting_created_at, quoting.deleted_at AS quoting_deleted_at,
           q1p.handle AS quoting_author_handle, q1p.stage_name AS quoting_author_stage_name,
           quoted.id AS qfp_id, quoted.body AS qfp_body, quoted.content_warning AS qfp_content_warning,
           quoted.created_at AS qfp_created_at, quoted.deleted_at AS qfp_deleted_at,
           q2p.handle AS q_author_handle, q2p.stage_name AS q_author_stage_name
         FROM mf_community.quote_post qp
         JOIN mf_community.feed_post quoted ON quoted.id = qp.quoted_post_id
         LEFT JOIN mf_community.feed_post quoting ON quoting.id = qp.quoting_post_id
         LEFT JOIN mf_profile.public_search_profiles q1p ON q1p.account_id = quoting.author_id
         LEFT JOIN mf_profile.public_search_profiles q2p ON q2p.account_id = quoted.author_id
         WHERE quoted.author_id = $1
           AND qp.consent_status = 'PENDING'
           AND quoted.deleted_at IS NULL
           AND (
             (quoting.id IS NOT NULL AND quoting.deleted_at IS NULL AND quoting.moderation_state = 'VISIBLE' AND quoting.visibility NOT IN ('DRAFT', 'PRIVATE'))
             OR (quoting.id IS NULL AND mf_community.is_feed_post_visible(qp.quoting_post_id, NULL))
           )
         ORDER BY qp.created_at DESC
         LIMIT 50`,
        [actorId],
      );
      return [200, { quotes: rows.map(formatQuoteRecord) }];
    }

    const postId = asUuid(params.get('postId'), 'post_id');
    const { rows } = await client.query(
      `SELECT
         qp.id, qp.quoting_post_id, qp.quoted_post_id, qp.author_id, qp.consent_status, qp.detached_at, qp.created_at,
         quoting.id AS quoting_id, quoting.body AS quoting_body, quoting.content_warning AS quoting_content_warning,
         quoting.created_at AS quoting_created_at, quoting.deleted_at AS quoting_deleted_at,
         q1p.handle AS quoting_author_handle, q1p.stage_name AS quoting_author_stage_name,
         quoted.id AS qfp_id, quoted.body AS qfp_body, quoted.content_warning AS qfp_content_warning,
         quoted.created_at AS qfp_created_at, quoted.deleted_at AS qfp_deleted_at,
         q2p.handle AS q_author_handle, q2p.stage_name AS q_author_stage_name
       FROM mf_community.quote_post qp
       LEFT JOIN mf_community.feed_post quoting ON quoting.id = qp.quoting_post_id
       LEFT JOIN mf_profile.public_search_profiles q1p ON q1p.account_id = quoting.author_id
       LEFT JOIN mf_community.feed_post quoted ON quoted.id = qp.quoted_post_id
       LEFT JOIN mf_profile.public_search_profiles q2p ON q2p.account_id = quoted.author_id
       WHERE (qp.quoted_post_id = $1 OR qp.quoting_post_id = $1)
         AND (
           (quoting.id IS NOT NULL AND quoting.deleted_at IS NULL AND quoting.moderation_state = 'VISIBLE' AND quoting.visibility NOT IN ('DRAFT', 'PRIVATE'))
           OR (quoting.id IS NULL AND mf_community.is_feed_post_visible(qp.quoting_post_id, NULL))
         )
       ORDER BY qp.created_at DESC
       LIMIT 50`,
      [postId],
    );
    return [200, { quotes: rows.map(formatQuoteRecord) }];
  }

  // ── 9. Detach Quote (FEP-044f) ──────────────────────────────────────────────
  if (route === 'feed/quotes/detach' && method === 'POST') {
    let whereSql;
    let queryParams;
    if (body.quoteId) {
      whereSql = 'qp.id = $1';
      queryParams = [asUuid(body.quoteId, 'quote_id')];
    } else if (body.quotingPostId && body.quotedPostId) {
      whereSql = 'qp.quoting_post_id = $1 AND qp.quoted_post_id = $2';
      queryParams = [
        asUuid(body.quotingPostId, 'quoting_post_id'),
        asUuid(body.quotedPostId, 'quoted_post_id'),
      ];
    } else {
      throw new FeedValidationError(400, 'INVALID_QUOTE_ID');
    }

    const { rows: [existing] } = await client.query(
      `SELECT qp.*, quoted.author_id AS quoted_author_id
       FROM mf_community.quote_post qp
       LEFT JOIN mf_community.feed_post quoted ON quoted.id = qp.quoted_post_id
       WHERE ${whereSql}
       FOR UPDATE OF qp`,
      queryParams,
    );
    if (!existing) {
      throw new FeedValidationError(404, 'QUOTE_NOT_FOUND');
    }
    if (existing.quoted_author_id !== actorId) {
      throw new FeedValidationError(403, 'FORBIDDEN');
    }

    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.quote_post
       SET consent_status = 'DETACHED_BY_AUTHOR'
       WHERE id = $1
       RETURNING *`,
      [existing.id],
    );

    return [200, {
      quote: {
        id: updated.id,
        quotingPostId: updated.quoting_post_id,
        quotedPostId: updated.quoted_post_id,
        authorId: updated.author_id,
        consentStatus: updated.consent_status,
        detachedAt: updated.detached_at ?? null,
        createdAt: updated.created_at,
        quotedPost: null,
      },
    }];
  }

  // ── 10. Approve Pending Quote ───────────────────────────────────────────────
  if (route === 'feed/quotes/approve' && method === 'POST') {
    const quoteId = asUuid(body.quoteId, 'quote_id');
    const { rows: [existing] } = await client.query(
      `SELECT qp.*, quoted.author_id AS quoted_author_id
       FROM mf_community.quote_post qp
       LEFT JOIN mf_community.feed_post quoted ON quoted.id = qp.quoted_post_id
       WHERE qp.id = $1
       FOR UPDATE OF qp`,
      [quoteId],
    );
    if (!existing) {
      throw new FeedValidationError(404, 'QUOTE_NOT_FOUND');
    }
    if (existing.quoted_author_id !== actorId) {
      throw new FeedValidationError(403, 'FORBIDDEN');
    }

    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.quote_post
       SET consent_status = 'APPROVED'
       WHERE id = $1
       RETURNING *`,
      [quoteId],
    );

    return [200, {
      quote: {
        id: updated.id,
        quotingPostId: updated.quoting_post_id,
        quotedPostId: updated.quoted_post_id,
        authorId: updated.author_id,
        consentStatus: updated.consent_status,
        detachedAt: updated.detached_at ?? null,
        createdAt: updated.created_at,
      },
    }];
  }

  // ── 11. Likes (Desired-state idempotent + legacy toggle) ────────────────────
  if (route === 'feed/likes/toggle' && method === 'POST') {
    const postId = asUuid(body.postId, 'post_id');
    const requestId = parseOptionalRequestId(body.requestId);
    const hasExplicit = body.liked !== undefined && body.liked !== null;
    if (hasExplicit && typeof body.liked !== 'boolean') {
      throw new FeedValidationError(400, 'INVALID_DESIRED_STATE');
    }

    const { rows: [existingLike] } = await client.query(
      'SELECT 1 FROM mf_community.feed_like WHERE post_id = $1 AND account_id = $2',
      [postId, actorId],
    );
    const desiredLiked = hasExplicit ? body.liked : !existingLike;

    if (desiredLiked) {
      const { rows: [vis] } = await client.query(
        'SELECT mf_community.is_feed_post_visible($1, $2) AS ok',
        [postId, actorId],
      );
      if (!vis?.ok) {
        throw new FeedValidationError(404, 'POST_NOT_FOUND');
      }
      await client.query(
        'INSERT INTO mf_community.feed_like (post_id, account_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [postId, actorId],
      );
    } else {
      await client.query(
        'DELETE FROM mf_community.feed_like WHERE post_id = $1 AND account_id = $2',
        [postId, actorId],
      );
    }

    const { rows: [updated] } = await client.query(
      'SELECT like_count FROM mf_community.feed_post WHERE id = $1',
      [postId],
    );
    const likeCount = Number(updated?.like_count ?? 0);
    return [200, {
      postId,
      liked: desiredLiked,
      likeCount,
      serverRevision: likeCount,
      ...(requestId ? { requestId } : {}),
    }];
  }

  // ── 12. Reposts (Desired-state idempotent + legacy toggle) ──────────────────
  if (route === 'feed/reposts/toggle' && method === 'POST') {
    const postId = asUuid(body.postId, 'post_id');
    const requestId = parseOptionalRequestId(body.requestId);
    const hasExplicit = body.reposted !== undefined && body.reposted !== null;
    if (hasExplicit && typeof body.reposted !== 'boolean') {
      throw new FeedValidationError(400, 'INVALID_DESIRED_STATE');
    }

    const { rows: [existingRepost] } = await client.query(
      'SELECT 1 FROM mf_community.feed_repost WHERE post_id = $1 AND account_id = $2',
      [postId, actorId],
    );
    const desiredReposted = hasExplicit ? body.reposted : !existingRepost;

    if (desiredReposted) {
      const { rows: [vis] } = await client.query(
        'SELECT mf_community.is_feed_post_visible($1, $2) AS ok',
        [postId, actorId],
      );
      if (!vis?.ok) {
        throw new FeedValidationError(404, 'POST_NOT_FOUND');
      }
      await client.query(
        'INSERT INTO mf_community.feed_repost (post_id, account_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [postId, actorId],
      );
    } else {
      await client.query(
        'DELETE FROM mf_community.feed_repost WHERE post_id = $1 AND account_id = $2',
        [postId, actorId],
      );
    }

    const { rows: [updated] } = await client.query(
      'SELECT repost_count FROM mf_community.feed_post WHERE id = $1',
      [postId],
    );
    const repostCount = Number(updated?.repost_count ?? 0);
    return [200, {
      postId,
      reposted: desiredReposted,
      repostCount,
      serverRevision: repostCount,
      ...(requestId ? { requestId } : {}),
    }];
  }

  // ── 13. Bookmarks List (with deleted-post tombstones) ───────────────────────
  if (route === 'feed/bookmarks' && method === 'GET') {
    const rawLimit = params.get('limit');
    const limit = rawLimit !== null ? parseStrictInt(rawLimit, 'INVALID_LIMIT') : 50;
    if (limit < 1 || limit > 50) {
      throw new FeedValidationError(400, 'INVALID_LIMIT');
    }

    const { rows: savedRows } = await client.query(
      `SELECT si.post_id, si.created_at AS saved_at, fp.*
       FROM mf_community.saved_item si
       LEFT JOIN mf_community.feed_post fp ON fp.id = si.post_id
       WHERE si.account_id = $1
       ORDER BY si.created_at DESC
       LIMIT $2`,
      [actorId, limit],
    );

    const visiblePostRows = savedRows.filter(r => r.id && !r.deleted_at);
    const hydrated = await hydratePosts(client, visiblePostRows, actorId);
    const hydratedById = new Map(hydrated.map(p => [p.id, p]));

    const bookmarks = savedRows.map(r => {
      const post = r.id && !r.deleted_at ? (hydratedById.get(r.post_id) ?? null) : null;
      if (!post) {
        return {
          postId: r.post_id,
          deleted: true,
          savedAt: r.saved_at,
        };
      }
      return {
        postId: r.post_id,
        deleted: false,
        savedAt: r.saved_at,
        post,
      };
    });

    return [200, { bookmarks }];
  }

  // ── 14. Bookmarks (Desired-state idempotent + legacy toggle) ────────────────
  if (route === 'feed/bookmarks/toggle' && method === 'POST') {
    const postId = asUuid(body.postId, 'post_id');
    const requestId = parseOptionalRequestId(body.requestId);
    const hasExplicit = body.saved !== undefined && body.saved !== null;
    if (hasExplicit && typeof body.saved !== 'boolean') {
      throw new FeedValidationError(400, 'INVALID_DESIRED_STATE');
    }
    const explicitSaved = hasExplicit ? body.saved : null;

    const { rows: [existingSave] } = await client.query(
      'SELECT 1 FROM mf_community.saved_item WHERE account_id = $1 AND post_id = $2',
      [actorId, postId],
    );

    if (explicitSaved === false || (explicitSaved === null && existingSave)) {
      await client.query(
        'DELETE FROM mf_community.saved_item WHERE account_id = $1 AND post_id = $2',
        [actorId, postId],
      );
      return [200, { postId, saved: false, ...(requestId ? { requestId } : {}) }];
    }

    const { rows: [vis] } = await client.query(
      'SELECT mf_community.is_feed_post_visible($1, $2) AS ok',
      [postId, actorId],
    );
    if (!vis?.ok) {
      throw new FeedValidationError(404, 'POST_NOT_FOUND');
    }

    await client.query(
      'INSERT INTO mf_community.saved_item (account_id, post_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [actorId, postId],
    );
    return [200, { postId, saved: true, ...(requestId ? { requestId } : {}) }];
  }

  // ── 15. Get Poll Summary ────────────────────────────────────────────────────
  if (route === 'feed/polls' && method === 'GET') {
    const rawPollId = params.get('pollId');
    const rawPostId = params.get('postId');
    let pollId = rawPollId ? asUuid(rawPollId, 'poll_id') : null;
    if (!pollId && rawPostId) {
      const postId = asUuid(rawPostId, 'post_id');
      const { rows: [row] } = await client.query(
        `SELECT COALESCE(
           (SELECT cp.id
            FROM mf_community.creative_poll cp
            JOIN mf_community.feed_post fp ON fp.id = cp.post_id AND fp.poll_id = cp.id
            WHERE cp.post_id = $1 AND fp.deleted_at IS NULL
            LIMIT 1),
           (SELECT fp.poll_id FROM mf_community.feed_post fp WHERE fp.id = $1 AND fp.deleted_at IS NULL LIMIT 1),
           (SELECT cp.id FROM mf_community.creative_poll cp WHERE cp.post_id = $1 ORDER BY cp.created_at DESC LIMIT 1)
         ) AS poll_id`,
        [postId],
      );
      pollId = row?.poll_id ?? null;
    }
    if (!pollId) {
      throw new FeedValidationError(404, 'POLL_NOT_FOUND');
    }
    const { rows: [row] } = await client.query(
      'SELECT mf_community.get_poll_summary($1) AS summary',
      [pollId],
    );
    if (!row?.summary) {
      throw new FeedValidationError(404, 'POLL_NOT_FOUND');
    }
    return [200, { poll: row.summary }];
  }

  // ── 16. Create Poll v2 ──────────────────────────────────────────────────────
  if (route === 'feed/polls/create' && method === 'POST') {
    const postId = body.postId ? asUuid(body.postId, 'post_id') : null;
    if (postId) {
      const { rows: [post] } = await client.query(
        'SELECT id, author_id, deleted_at, poll_id FROM mf_community.feed_post WHERE id = $1 FOR UPDATE',
        [postId],
      );
      if (!post || post.deleted_at) {
        throw new FeedValidationError(404, 'POST_NOT_FOUND');
      }
      if (post.author_id !== actorId) {
        throw new FeedValidationError(403, 'FORBIDDEN');
      }
      if (post.poll_id) {
        throw new FeedValidationError(409, 'POLL_ALREADY_EXISTS');
      }
      const { rows: existingPolls } = await client.query(
        'SELECT 1 FROM mf_community.creative_poll WHERE post_id = $1 LIMIT 1',
        [postId],
      );
      if (existingPolls.length > 0) {
        throw new FeedValidationError(409, 'POLL_ALREADY_EXISTS');
      }
    }

    const created = await createPollRow(client, actorId, body, postId);
    if (postId) {
      await client.query(
        'UPDATE mf_community.feed_post SET poll_id = $1 WHERE id = $2',
        [created.id, postId],
      );
    }

    const { rows: [summaryRow] } = await client.query(
      'SELECT mf_community.get_poll_summary($1) AS summary',
      [created.id],
    );
    return [201, { poll: summaryRow.summary }];
  }

  // ── 17. Vote in Poll ────────────────────────────────────────────────────────
  if (route === 'feed/polls/vote' && method === 'POST') {
    const pollId = asUuid(body.pollId, 'poll_id');
    const requestId = parseOptionalRequestId(body.requestId);
    const hasExpectedVotes = body.expectedVotesCount !== undefined && body.expectedVotesCount !== null;
    const expectedVotesCount = hasExpectedVotes
      ? parseStrictInt(body.expectedVotesCount, 'INVALID_EXPECTED_REVISION')
      : null;
    const { rows: [poll] } = await client.query(
      'SELECT * FROM mf_community.creative_poll WHERE id = $1',
      [pollId],
    );
    if (!poll) {
      throw new FeedValidationError(404, 'POLL_NOT_FOUND');
    }
    if (poll.post_id) {
      const { rows: [vis] } = await client.query(
        'SELECT mf_community.is_feed_post_visible($1, $2) AS ok',
        [poll.post_id, actorId],
      );
      if (!vis?.ok) throw new FeedValidationError(404, 'POLL_NOT_FOUND');
    }
    if (poll.closed_at || (poll.closes_at && Date.parse(poll.closes_at) <= Date.now())) {
      throw new FeedValidationError(409, 'POLL_CLOSED');
    }
    if (expectedVotesCount !== null) {
      const { rows: [curSummary] } = await client.query(
        'SELECT mf_community.get_poll_summary($1) AS summary',
        [pollId],
      );
      const currentVotes = Number(curSummary?.summary?.votesCount ?? 0);
      if (currentVotes !== expectedVotesCount) {
        throw new FeedValidationError(409, 'POLL_STATE_CONFLICT', { currentVotesCount: currentVotes });
      }
    }

    let optionIndex = 0;
    let optionIndices = [];
    let scaleValue = null;
    let textAnswer = null;

    if (poll.poll_type === 'single') {
      const idx = parseStrictInt(body.optionIndex, 'INVALID_POLL_SELECTION');
      const len = Array.isArray(poll.options) ? poll.options.length : 0;
      if (idx < 0 || idx >= len) {
        throw new FeedValidationError(400, 'INVALID_POLL_SELECTION');
      }
      optionIndex = idx;
      optionIndices = [idx];
    } else if (poll.poll_type === 'multi') {
      if (!Array.isArray(body.optionIndices) || body.optionIndices.length === 0) {
        throw new FeedValidationError(400, 'INVALID_POLL_SELECTION');
      }
      const len = Array.isArray(poll.options) ? poll.options.length : 0;
      const maxChoices = poll.max_choices ?? len;
      const indices = body.optionIndices.map(v => parseStrictInt(v, 'INVALID_POLL_SELECTION'));
      const unique = new Set(indices);
      if (
        unique.size !== indices.length ||
        indices.length > maxChoices ||
        indices.some(v => v < 0 || v >= len)
      ) {
        throw new FeedValidationError(400, 'INVALID_POLL_SELECTION');
      }
      optionIndices = indices;
      optionIndex = indices[0];
    } else if (poll.poll_type === 'scale') {
      const val = parseStrictInt(body.scaleValue, 'INVALID_POLL_SELECTION');
      if (val < poll.scale_min || val > poll.scale_max) {
        throw new FeedValidationError(400, 'INVALID_POLL_SELECTION');
      }
      scaleValue = val;
      optionIndex = val - poll.scale_min;
    } else {
      const txt = String(body.textAnswer ?? '').trim();
      if (txt.length < 1 || txt.length > 500) {
        throw new FeedValidationError(400, 'INVALID_POLL_SELECTION');
      }
      textAnswer = txt;
      optionIndex = 0;
    }

    await client.query(
      `INSERT INTO mf_community.poll_vote
         (poll_id, voter_id, option_index, option_indices, scale_value, text_answer)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (poll_id, voter_id) DO UPDATE
       SET option_index = EXCLUDED.option_index,
           option_indices = EXCLUDED.option_indices,
           scale_value = EXCLUDED.scale_value,
           text_answer = EXCLUDED.text_answer`,
      [pollId, actorId, optionIndex, optionIndices, scaleValue, textAnswer],
    );

    const { rows: [summaryRow] } = await client.query(
      'SELECT mf_community.get_poll_summary($1) AS summary',
      [pollId],
    );
    return [200, { poll: summaryRow.summary, ...(requestId ? { requestId } : {}) }];
  }

  // ── 18. Skip Poll (deduplicated) ────────────────────────────────────────────
  if (route === 'feed/polls/skip' && method === 'POST') {
    const pollId = asUuid(body.pollId, 'poll_id');
    const requestId = parseOptionalRequestId(body.requestId);
    const { rows: [poll] } = await client.query(
      'SELECT id, post_id, allow_skip, closes_at, closed_at FROM mf_community.creative_poll WHERE id = $1',
      [pollId],
    );
    if (!poll) {
      throw new FeedValidationError(404, 'POLL_NOT_FOUND');
    }
    if (poll.post_id) {
      const { rows: [vis] } = await client.query(
        'SELECT mf_community.is_feed_post_visible($1, $2) AS ok',
        [poll.post_id, actorId],
      );
      if (!vis?.ok) throw new FeedValidationError(404, 'POLL_NOT_FOUND');
    }
    if (poll.closed_at || (poll.closes_at && Date.parse(poll.closes_at) <= Date.now())) {
      throw new FeedValidationError(409, 'POLL_CLOSED');
    }
    if (poll.allow_skip === false) {
      throw new FeedValidationError(400, 'POLL_SKIP_DISABLED');
    }

    let deduplicated = false;
    await client.query('SAVEPOINT sp_poll_skip');
    try {
      await client.query(
        'INSERT INTO mf_community.poll_skip (poll_id, voter_id) VALUES ($1, $2)',
        [pollId, actorId],
      );
      await client.query('RELEASE SAVEPOINT sp_poll_skip');
    } catch (err) {
      await client.query('ROLLBACK TO SAVEPOINT sp_poll_skip');
      await client.query('RELEASE SAVEPOINT sp_poll_skip');
      const errMsg = String(err?.message || '');
      if (err?.code === '23505' && !errMsg.includes('POLL_ALREADY_VOTED')) {
        deduplicated = true;
      } else {
        throw err;
      }
    }

    const { rows: [summaryRow] } = await client.query(
      'SELECT mf_community.get_poll_summary($1) AS summary',
      [pollId],
    );
    return [200, {
      skipped: true,
      deduplicated,
      skipsCount: Number(summaryRow?.summary?.skipsCount ?? 0),
      poll: summaryRow.summary,
      ...(requestId ? { requestId } : {}),
    }];
  }

  // ── 19. Surveys List / Detail ───────────────────────────────────────────────
  if (route === 'feed/surveys' && method === 'GET') {
    const rawSurveyId = params.get('surveyId');
    if (rawSurveyId) {
      const surveyId = asUuid(rawSurveyId, 'survey_id');
      const { rows: [s] } = await client.query(
        'SELECT * FROM mf_community.survey_template WHERE id = $1',
        [surveyId],
      );
      if (!s) throw new FeedValidationError(404, 'SURVEY_NOT_FOUND');
      let viewerResponded = false;
      if (actorId) {
        const { rows: resp } = await client.query(
          'SELECT 1 FROM mf_community.survey_response WHERE survey_id = $1 AND respondent_id = $2',
          [surveyId, actorId],
        );
        viewerResponded = resp.length > 0;
      }
      return [200, {
        surveys: [{
          id: s.id,
          creatorId: s.creator_id,
          title: s.title,
          questions: Array.isArray(s.questions_json) ? s.questions_json : [],
          isFinancialOffering: Boolean(s.is_financial_offering),
          closesAt: s.closes_at ?? null,
          createdAt: s.created_at,
          viewerResponded,
        }],
      }];
    }

    const { rows } = await client.query(
      'SELECT * FROM mf_community.survey_template ORDER BY created_at DESC LIMIT 50',
    );
    const respondedSet = new Set();
    if (actorId && rows.length > 0) {
      const { rows: respRows } = await client.query(
        'SELECT survey_id FROM mf_community.survey_response WHERE respondent_id = $1 AND survey_id = ANY($2::uuid[])',
        [actorId, rows.map(r => r.id)],
      );
      for (const rr of respRows) respondedSet.add(rr.survey_id);
    }
    return [200, {
      surveys: rows.map(s => ({
        id: s.id,
        creatorId: s.creator_id,
        title: s.title,
        questions: Array.isArray(s.questions_json) ? s.questions_json : [],
        isFinancialOffering: Boolean(s.is_financial_offering),
        closesAt: s.closes_at ?? null,
        createdAt: s.created_at,
        viewerResponded: respondedSet.has(s.id),
      })),
    }];
  }

  // ── 20. Survey Create ───────────────────────────────────────────────────────
  if (route === 'feed/surveys/create' && method === 'POST') {
    const v = validateSurveyInput(body);
    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.survey_template
         (creator_id, title, questions_json, is_financial_offering, closes_at)
       VALUES ($1, $2, $3::jsonb, false, $4)
       RETURNING *`,
      [actorId, v.title, JSON.stringify(v.questions), v.closesAt],
    );
    return [201, {
      survey: {
        id: created.id,
        creatorId: created.creator_id,
        title: created.title,
        questions: Array.isArray(created.questions_json) ? created.questions_json : [],
        isFinancialOffering: false,
        closesAt: created.closes_at ?? null,
        createdAt: created.created_at,
        viewerResponded: false,
      },
    }];
  }

  // ── 21. Survey Respond ──────────────────────────────────────────────────────
  if (route === 'feed/surveys/respond' && method === 'POST') {
    const surveyId = asUuid(body.surveyId, 'survey_id');
    const { rows: [survey] } = await client.query(
      'SELECT * FROM mf_community.survey_template WHERE id = $1',
      [surveyId],
    );
    if (!survey) {
      throw new FeedValidationError(404, 'SURVEY_NOT_FOUND');
    }
    if (survey.closes_at && Date.parse(survey.closes_at) <= Date.now()) {
      throw new FeedValidationError(409, 'SURVEY_CLOSED');
    }
    const cleanAnswers = validateSurveyAnswers(survey.questions_json, body.answers);

    let created;
    try {
      const { rows } = await client.query(
        `INSERT INTO mf_community.survey_response (survey_id, respondent_id, answers_json)
         VALUES ($1, $2, $3::jsonb)
         RETURNING *`,
        [surveyId, actorId, JSON.stringify(cleanAnswers)],
      );
      created = rows[0];
    } catch (err) {
      if (err?.code === '23505') {
        throw new FeedValidationError(409, 'SURVEY_ALREADY_SUBMITTED');
      }
      throw err;
    }

    return [201, {
      response: {
        id: created.id,
        surveyId: created.survey_id,
        respondentId: created.respondent_id,
        answers: Array.isArray(created.answers_json) ? created.answers_json : [],
        submittedAt: created.submitted_at,
      },
    }];
  }

  return [404, { error: 'NOT_FOUND' }];
}
