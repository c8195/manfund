import { createHash } from 'node:crypto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;
const EMOJI_NAME_RE = /^[a-z0-9_+-]{2,48}$/;
const REACTION_NAME_RE = /^[a-z0-9_+-]{1,48}$/;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_DATA_URL_RE = /^data:image\/png;base64,([A-Za-z0-9+/=\r\n]+)$/;

const VALID_ROLES = new Set(['owner', 'admin', 'member', 'guest']);
const VALID_PRIORITIES = new Set(['standard', 'important', 'urgent']);
const VALID_DRAFT_SCOPES = new Set(['channel', 'dm', 'feed', 'article']);
const VALID_RECURRENCE = new Set(['daily', 'weekly', 'monthly']);
const PG_INT32_MIN = -2147483648;
const PG_INT32_MAX = 2147483647;

function isPgInt32(n) {
  return Number.isInteger(n) && n >= PG_INT32_MIN && n <= PG_INT32_MAX;
}

export const M3_CHANNEL_ROUTES = new Set([
  'channels',
  'channels/create',
  'channels/update',
  'channels/dm',
  'channels/members',
  'channels/members/invite',
  'channels/members/kick',
  'channels/members/role',
  'channels/read',
  'channels/typing',
  'categories',
  'categories/upsert',
  'categories/order',
  'categories/delete',
  'join-requests',
  'join-requests/create',
  'join-requests/decide',
  'join-requests/withdraw',
  'bookmarks',
  'bookmarks/upsert',
  'bookmarks/reorder',
  'bookmarks/delete',
  'channels/posts',
  'channels/posts/create',
  'channels/posts/edit',
  'channels/posts/revisions',
  'channels/posts/restore',
  'channels/posts/pin',
  'channels/posts/priority',
  'channels/posts/acknowledge',
  'channels/posts/reveal',
  'channels/posts/burn',
  'channels/posts/burn-audit',
  'emojis',
  'emojis/create',
  'emojis/delete',
  'reactions/toggle',
  'drafts',
  'drafts/upsert',
  'drafts/delete',
  'scheduled-posts',
  'scheduled-posts/create',
  'scheduled-posts/cancel',
  'reminders',
  'reminders/create',
  'reminders/complete',
]);

const activeBurnTimers = new Set();

export function clearBurnTimers() {
  for (const timer of activeBurnTimers) {
    clearTimeout(timer);
  }
  activeBurnTimers.clear();
}

export function scheduleBurnTimer(pool, postId, ttlMs) {
  if (!pool || !postId || !UUID_RE.test(String(postId))) return null;
  const numericTtl = Number.isFinite(Number(ttlMs)) ? Math.max(0, Number(ttlMs)) : 0;
  const delayMs = Math.min(310_000, Math.round(numericTtl) + 50);
  const timer = setTimeout(async () => {
    activeBurnTimers.delete(timer);
    let client;
    try {
      client = await pool.connect();
      await client.query('SELECT mf_community.burn_expired_post($1)', [postId]);
    } catch {
      // Safely ignore pool-closed or teardown errors
    } finally {
      try {
        client?.release?.();
      } catch {
        // Ignore release errors on closed pool
      }
    }
  }, delayMs);
  timer.unref?.();
  activeBurnTimers.add(timer);
  return timer;
}

class HttpError extends Error {
  constructor(status, code, extra = undefined) {
    super(code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

function digest(value) {
  return createHash('sha256').update(value).digest();
}

export function asUuid(val, field = 'ID') {
  if (typeof val !== 'string' || !UUID_RE.test(val.trim())) {
    throw new HttpError(400, `INVALID_${field.toUpperCase()}`);
  }
  return val.trim();
}

export function validateBookmarkUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    throw new HttpError(400, 'INVALID_BOOKMARK_URL');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 1024 || !trimmed.startsWith('https://')) {
    throw new HttpError(400, 'INVALID_BOOKMARK_URL');
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new HttpError(400, 'INVALID_BOOKMARK_URL');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !parsed.hostname) {
    throw new HttpError(400, 'INVALID_BOOKMARK_URL');
  }
  return parsed.toString();
}

export function parsePngDataUrl(imageDataUrl, expectedSha256 = undefined) {
  if (typeof imageDataUrl !== 'string' || imageDataUrl.length > 65536) {
    throw new HttpError(400, 'INVALID_PNG_IMAGE');
  }
  const m = PNG_DATA_URL_RE.exec(imageDataUrl.trim());
  if (!m) {
    throw new HttpError(400, 'INVALID_PNG_IMAGE');
  }
  const rawB64 = m[1].replace(/\s+/g, '');
  if (!rawB64 || rawB64.length % 4 === 1) {
    throw new HttpError(400, 'INVALID_PNG_IMAGE');
  }
  const bytes = Buffer.from(rawB64, 'base64');
  if (bytes.length < 8 || !bytes.subarray(0, 8).equals(PNG_MAGIC)) {
    throw new HttpError(400, 'INVALID_PNG_MAGIC');
  }
  const mediaSha256 = createHash('sha256').update(bytes).digest('hex');
  if (expectedSha256 !== undefined && expectedSha256 !== null && String(expectedSha256).trim() !== '') {
    const cleanExpected = String(expectedSha256).trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(cleanExpected) || cleanExpected !== mediaSha256) {
      throw new HttpError(400, 'MEDIA_SHA256_MISMATCH');
    }
  }
  return { bytes, mediaSha256, imageDataUrl: `data:image/png;base64,${bytes.toString('base64')}` };
}

function normalizeConnectionId(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 128);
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
  if (err instanceof HttpError) {
    return [err.status, { error: err.code, ...(err.extra || {}) }];
  }
  const rawMsg = String(err?.message || '').split('\n')[0].trim();
  const code = err?.code || '';
  if (rawMsg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (rawMsg === 'NOT_FOUND' || rawMsg.endsWith('_NOT_FOUND')) {
    return [404, { error: rawMsg }];
  }
  if (code === '22003') {
    return [400, { error: 'INVALID_INTEGER_RANGE' }];
  }
  if (
    code === '22023' ||
    code === '22P02' ||
    code === '23514' ||
    code === 'P0001' ||
    rawMsg.startsWith('INVALID_') ||
    rawMsg.includes('LAST_OWNER_PROTECTED') ||
    rawMsg.includes('POST_NOT_BURN_ON_READ') ||
    rawMsg.includes('SELF_DM_FORBIDDEN') ||
    rawMsg.includes('GROUP_DM_MAX_8_MEMBERS')
  ) {
    const safe = /^[A-Z0-9_]{3,64}$/.test(rawMsg) ? rawMsg : 'INVALID_REQUEST';
    return [400, { error: safe }];
  }
  if (
    code === '42501' ||
    rawMsg.includes('FORBIDDEN') ||
    rawMsg.includes('NOT_CHANNEL_MEMBER') ||
    rawMsg.includes('OWNER_ROLE_REQUIRED') ||
    rawMsg.includes('BLOCKED_USER')
  ) {
    const safe = /^[A-Z0-9_]{3,64}$/.test(rawMsg) ? rawMsg : 'FORBIDDEN';
    return [403, { error: safe }];
  }
  if (code === '23505') return [409, { error: 'CONFLICT' }];
  if (code === '23503') return [400, { error: 'REFERENCE_NOT_FOUND' }];
  return [500, { error: 'CHANNELS_ERROR' }];
}

function formatChannelRow(row) {
  return {
    id: row.id,
    projectId: row.project_id ?? null,
    slug: row.slug,
    displayName: row.display_name,
    channelType: row.channel_type,
    creatorId: row.creator_id,
    purpose: row.purpose ?? '',
    discoverable: Boolean(row.discoverable),
    archivedAt: row.archived_at ?? null,
    unreadCount: Number(row.unread_count ?? 0),
    lastReadSeq: Number(row.last_read_seq ?? 0),
    latestSeq: Number(row.latest_seq ?? 0),
    memberCount: Number(row.member_count ?? 0),
    isMember: Boolean(row.is_member),
    myRole: row.my_role ?? null,
    peers: Array.isArray(row.peers) ? row.peers : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
  };
}

function formatCategoryRow(row) {
  return {
    id: row.id,
    accountId: row.account_id,
    displayName: row.display_name,
    sortOrder: Number(row.sort_order ?? 0),
    channelIds: Array.isArray(row.channel_ids) ? row.channel_ids : [],
    createdAt: row.created_at,
  };
}

function formatBookmarkRow(row) {
  return {
    id: row.id,
    channelId: row.channel_id,
    displayName: row.display_name,
    url: row.url,
    emoji: row.emoji ?? '',
    sortOrder: Number(row.sort_order ?? 0),
    bookmarkType: row.bookmark_type ?? 'link',
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
  };
}

function formatEmojiRow(row) {
  return {
    id: row.id,
    name: row.name,
    glyph: row.glyph ?? '',
    imageDataUrl: row.image_data_url ?? null,
    mediaSha256: row.media_sha256,
    creatorId: row.creator_id,
    createdAt: row.created_at,
  };
}

function formatPostRow(row) {
  const burnOnRead = Boolean(row.burn_on_read);
  const isEphemeral = Boolean(row.is_ephemeral);
  const isBurnType = burnOnRead || isEphemeral;
  const burnedAt = row.burned_at ?? null;
  const body = burnedAt ? '[BURNED]' : (isBurnType ? null : row.body);
  const acks = Array.isArray(row.acknowledgements) ? row.acknowledgements : [];
  const reactions = Array.isArray(row.reactions) ? row.reactions : [];
  return {
    id: row.id,
    seq: Number(row.seq ?? 0),
    channelId: row.channel_id,
    authorId: row.author_id,
    authorHandle: row.author_handle ?? null,
    authorStageName: row.author_stage_name ?? null,
    authorIsBot: Boolean(row.author_is_bot),
    rootPostId: row.root_post_id ?? null,
    replyToPostId: row.reply_to_post_id ?? null,
    body,
    isLocked: isBurnType && !burnedAt,
    priority: row.priority ?? 'standard',
    isPinned: Boolean(row.is_pinned),
    pinnedAt: row.pinned_at ?? null,
    pinnedBy: row.pinned_by ?? null,
    isEphemeral,
    burnOnRead,
    burnTtlSeconds: Number(row.burn_ttl_seconds ?? 10),
    burnedAt,
    revealedAt: row.revealed_at ?? null,
    burnExpiresAt: row.burn_expires_at ?? null,
    revision: Number(row.revision ?? 1),
    replyCount: Number(row.reply_count ?? 0),
    reactions,
    acknowledgements: acks,
    acknowledgementCount: acks.length,
    acknowledgedByMe: Boolean(row.acknowledged_by_me),
    myReminder: row.my_reminder ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
  };
}

function formatDraftRow(row) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    scope: row.scope,
    targetId: row.target_id ?? null,
    rootPostId: row.root_post_id ?? null,
    payload: row.payload && typeof row.payload === 'object' ? row.payload : {},
    version: Number(row.version ?? 1),
    connectionId: row.connection_id ?? null,
    updatedAt: row.updated_at,
  };
}

function formatScheduledPostRow(row) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    channelId: row.channel_id,
    payload: row.payload && typeof row.payload === 'object' ? row.payload : {},
    scheduledAt: row.scheduled_at,
    recurrenceRule: row.recurrence_rule ?? null,
    status: row.status,
    attempts: Number(row.attempts ?? 0),
    lastError: row.last_error ?? null,
    sentPostId: row.sent_post_id ?? null,
    sentAt: row.sent_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
  };
}

function formatReminderRow(row) {
  return {
    id: row.id,
    accountId: row.account_id,
    postId: row.post_id,
    remindAt: row.remind_at,
    note: row.note ?? '',
    firedAt: row.fired_at ?? null,
    completedAt: row.completed_at ?? null,
    createdAt: row.created_at,
  };
}

async function loadBotAccountIdSet(client, accountIds) {
  const uniqueIds = [...new Set(accountIds.filter(Boolean))];
  const set = new Set();
  if (uniqueIds.length === 0) return set;
  const res = await client.query(
    'SELECT mf_community.get_bot_badges($1::uuid[]) AS badges',
    [uniqueIds],
  );
  const badges = Array.isArray(res?.rows?.[0]?.badges) ? res.rows[0].badges : [];
  for (const b of badges) {
    if (b?.accountId) set.add(b.accountId);
  }
  return set;
}

async function resolveAccountsByHandles(client, rawHandles) {
  if (!Array.isArray(rawHandles) || rawHandles.length === 0) return [];
  const cleanHandles = [];
  for (const rawHandle of rawHandles) {
    const clean = String(rawHandle ?? '').trim().replace(/^@/, '').toLowerCase();
    if (!clean) throw new HttpError(400, 'INVALID_HANDLE');
    cleanHandles.push(clean);
  }
  const uniqueHandles = [...new Set(cleanHandles)];
  const { rows } = await client.query(
    'SELECT account_id, lower(handle) AS handle FROM mf_profile.public_search_profiles WHERE lower(handle) = ANY($1::text[])',
    [uniqueHandles],
  );
  const byHandle = new Map(rows.map(r => [r.handle, r.account_id]));
  return cleanHandles.map((h) => {
    const accountId = byHandle.get(h);
    if (!accountId) throw new HttpError(404, 'ACCOUNT_NOT_FOUND');
    return accountId;
  });
}

async function getChannelAndRole(client, channelId, actorId) {
  const { rows: [chan] } = await client.query(
    `SELECT wc.*, cm.role AS my_role
     FROM mf_community.workspace_channel wc
     LEFT JOIN mf_community.channel_member cm
       ON cm.channel_id = wc.id AND cm.account_id = $2
     WHERE wc.id = $1`,
    [channelId, actorId],
  );
  if (!chan) throw new HttpError(404, 'CHANNEL_NOT_FOUND');
  return chan;
}

async function requireMember(client, channelId, actorId) {
  const chan = await getChannelAndRole(client, channelId, actorId);
  if (!chan.my_role) throw new HttpError(403, 'NOT_CHANNEL_MEMBER');
  return chan;
}

function isAdminRole(role) {
  return role === 'owner' || role === 'admin';
}

export async function postgresChannels(
  pool,
  {
    route,
    method,
    body = {},
    token,
    params = new URLSearchParams(),
    connectionId = null,
    scheduleBurnTimer: burnTimerHook = scheduleBurnTimer,
  } = {},
) {
  if (!M3_CHANNEL_ROUTES.has(route)) {
    return [404, { error: 'NOT_FOUND' }];
  }
  if (!pool) {
    return [503, { error: 'COMMUNITY_UNAVAILABLE' }];
  }
  if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return [401, { error: 'UNAUTHORIZED' }];
  }

  const searchParams = normalizeSearchParams(params);
  const effConnId = normalizeConnectionId(connectionId ?? body?.connectionId);

  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '3s'");

    const bearerHash = digest(token);
    await client.query("SELECT pg_catalog.set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
    const { rows: [actorRow] } = await client.query(
      'SELECT mf_engagements.require_active_actor($1) AS account_id',
      [bearerHash],
    );
    const actorId = actorRow?.account_id;
    if (!actorId) throw new HttpError(401, 'UNAUTHORIZED');
    await client.query("SELECT pg_catalog.set_config('manfund.account_id', $1, true)", [actorId]);
    if (effConnId) {
      await client.query("SELECT pg_catalog.set_config('manfund.connection_id', $1, true)", [effConnId]);
    }

    const result = await dispatchRoute(client, {
      pool,
      actorId,
      route,
      method: (method || 'GET').toUpperCase(),
      body: body || {},
      params: searchParams,
      connectionId: effConnId,
      burnTimerHook,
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

async function dispatchRoute(client, { pool, actorId, route, method, body, params, connectionId, burnTimerHook }) {
  // ── 1. Channels & DMs ───────────────────────────────────────────────────────
  if (route === 'channels' && method === 'GET') {
    const { rows } = await client.query(
      `SELECT
         wc.*,
         cm.role AS my_role,
         (cm.account_id IS NOT NULL) AS is_member,
         COALESCE(cm.last_read_seq, 0) AS last_read_seq,
         COALESCE((SELECT max(cp.seq) FROM mf_community.channel_post cp WHERE cp.channel_id = wc.id), 0) AS latest_seq,
         CASE
           WHEN cm.account_id IS NULL THEN 0
           ELSE (
             SELECT count(*)::int
             FROM mf_community.channel_post cp
             WHERE cp.channel_id = wc.id
               AND cp.seq > COALESCE(cm.last_read_seq, 0)
               AND cp.author_id <> $1
               AND cp.burned_at IS NULL
           )
         END AS unread_count,
         (SELECT count(*)::int FROM mf_community.channel_member m WHERE m.channel_id = wc.id) AS member_count,
         CASE
           WHEN wc.channel_type IN ('dm', 'group_dm') THEN COALESCE((
             SELECT pg_catalog.jsonb_agg(
               pg_catalog.jsonb_build_object(
                 'accountId', m.account_id,
                 'handle', psp.handle,
                 'stageName', psp.stage_name
               ) ORDER BY m.joined_at ASC
             )
             FROM mf_community.channel_member m
             LEFT JOIN mf_profile.public_search_profiles psp ON psp.account_id = m.account_id
             WHERE m.channel_id = wc.id
           ), '[]'::jsonb)
           ELSE '[]'::jsonb
         END AS peers
       FROM mf_community.workspace_channel wc
       LEFT JOIN mf_community.channel_member cm
         ON cm.channel_id = wc.id AND cm.account_id = $1
       ORDER BY wc.created_at DESC
       LIMIT 200`,
      [actorId],
    );
    return [200, { channels: rows.map(formatChannelRow) }];
  }

  if (route === 'channels/create' && method === 'POST') {
    const channelType = String(body.channelType || '').trim();
    if (channelType === 'dm' || channelType === 'group_dm') {
      throw new HttpError(400, 'USE_DM_ENDPOINT');
    }
    if (channelType !== 'public' && channelType !== 'private') {
      throw new HttpError(400, 'INVALID_CHANNEL_TYPE');
    }
    const slug = String(body.slug || '').trim().toLowerCase();
    if (!SLUG_RE.test(slug)) {
      throw new HttpError(400, 'INVALID_SLUG');
    }
    const displayName = String(body.displayName || '').trim();
    if (displayName.length < 2 || displayName.length > 80) {
      throw new HttpError(400, 'INVALID_DISPLAY_NAME');
    }
    const discoverable = Boolean(body.discoverable);
    if (discoverable && channelType !== 'private') {
      throw new HttpError(400, 'DISCOVERABLE_PRIVATE_ONLY');
    }
    const purpose = String(body.purpose || '').trim().slice(0, 300);
    const projectId = body.projectId ? asUuid(body.projectId, 'project_id') : null;

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.workspace_channel (project_id, slug, display_name, channel_type, creator_id, purpose, discoverable)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [projectId, slug, displayName, channelType, actorId, purpose, discoverable],
    );
    await client.query(
      `INSERT INTO mf_community.channel_member (channel_id, account_id, role)
       VALUES ($1, $2, 'owner')
       ON CONFLICT (channel_id, account_id) DO NOTHING`,
      [created.id, actorId],
    );
    return [201, { channel: formatChannelRow({ ...created, is_member: true, my_role: 'owner', member_count: 1 }) }];
  }

  if (route === 'channels/update' && method === 'POST') {
    const channelId = asUuid(body.channelId, 'channel_id');
    const existing = await requireMember(client, channelId, actorId);
    if (!isAdminRole(existing.my_role)) {
      throw new HttpError(403, 'FORBIDDEN');
    }
    const displayName = body.displayName !== undefined ? String(body.displayName).trim() : existing.display_name;
    if (displayName.length < 2 || displayName.length > 80) {
      throw new HttpError(400, 'INVALID_DISPLAY_NAME');
    }
    const purpose = body.purpose !== undefined ? String(body.purpose).trim().slice(0, 300) : existing.purpose;
    let discoverable = existing.discoverable;
    if (body.discoverable !== undefined) {
      discoverable = Boolean(body.discoverable);
      if (discoverable && existing.channel_type !== 'private') {
        throw new HttpError(400, 'DISCOVERABLE_PRIVATE_ONLY');
      }
    }
    let archivedAt = existing.archived_at;
    if (body.archived !== undefined) {
      archivedAt = body.archived ? (existing.archived_at || new Date().toISOString()) : null;
    }

    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.workspace_channel
       SET display_name = $2,
           purpose = $3,
           discoverable = $4,
           archived_at = $5,
           updated_at = pg_catalog.clock_timestamp()
       WHERE id = $1
       RETURNING *`,
      [channelId, displayName, purpose, discoverable, archivedAt],
    );
    return [200, { channel: formatChannelRow({ ...updated, is_member: true, my_role: existing.my_role }) }];
  }

  if (route === 'channels/dm' && method === 'POST') {
    const peerIds = new Set();
    if (Array.isArray(body.peerAccountIds)) {
      for (const rawId of body.peerAccountIds) {
        peerIds.add(asUuid(rawId, 'peer_account_id'));
      }
    }
    if (Array.isArray(body.peerHandles) && body.peerHandles.length > 0) {
      const resolvedIds = await resolveAccountsByHandles(client, body.peerHandles);
      for (const resolvedId of resolvedIds) {
        peerIds.add(resolvedId);
      }
    }
    const peerArray = [...peerIds];
    if (peerArray.length === 0) {
      throw new HttpError(400, 'PEERS_REQUIRED');
    }
    const displayName = typeof body.displayName === 'string' && body.displayName.trim() ? body.displayName.trim() : null;
    const { rows: [resRow] } = await client.query(
      'SELECT mf_community.find_or_create_dm_channel($1, $2::uuid[], $3) AS channel',
      [actorId, peerArray, displayName],
    );
    const ch = resRow?.channel;
    const enriched = await getChannelAndRole(client, ch.id, actorId);
    return [200, { channel: formatChannelRow({ ...enriched, is_member: true }) }];
  }

  // ── 2. Channel Members, Read Seq & Typing ───────────────────────────────────
  if (route === 'channels/members' && method === 'GET') {
    const channelId = asUuid(params.get('channelId'), 'channel_id');
    const chan = await getChannelAndRole(client, channelId, actorId);
    if (chan.channel_type !== 'public' && !chan.my_role) {
      throw new HttpError(403, 'FORBIDDEN');
    }
    const { rows } = await client.query(
      `SELECT
         cm.account_id,
         cm.role,
         cm.notify_level,
         cm.last_read_seq,
         cm.joined_at,
         psp.handle,
         psp.stage_name,
         ap.status AS presence_status,
         ap.custom_text AS presence_text
       FROM mf_community.channel_member cm
       LEFT JOIN mf_profile.public_search_profiles psp ON psp.account_id = cm.account_id
       LEFT JOIN mf_community.account_presence ap ON ap.account_id = cm.account_id
       WHERE cm.channel_id = $1
       ORDER BY
         CASE cm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'member' THEN 2 ELSE 3 END,
         cm.joined_at ASC`,
      [channelId],
    );
    const botSet = await loadBotAccountIdSet(client, rows.map(r => r.account_id));
    return [200, {
      members: rows.map(r => ({
        accountId: r.account_id,
        handle: r.handle ?? null,
        stageName: r.stage_name ?? null,
        isBot: botSet.has(r.account_id),
        role: r.role,
        notifyLevel: r.notify_level,
        lastReadSeq: Number(r.last_read_seq ?? 0),
        joinedAt: r.joined_at,
        presence: r.presence_status
          ? { status: r.presence_status, customText: r.presence_text ?? '' }
          : undefined,
      })),
    }];
  }

  if (route === 'channels/members/invite' && method === 'POST') {
    const channelId = asUuid(body.channelId, 'channel_id');
    const chan = await getChannelAndRole(client, channelId, actorId);
    if (chan.channel_type === 'dm') {
      throw new HttpError(403, 'DM_INVITE_FORBIDDEN');
    }

    const targets = [];
    if (Array.isArray(body.accountIds)) {
      for (const id of body.accountIds) targets.push(asUuid(id, 'account_id'));
    }
    if (body.accountId) {
      targets.push(asUuid(body.accountId, 'account_id'));
    }
    const handleInputs = [];
    if (Array.isArray(body.handles)) {
      handleInputs.push(...body.handles);
    }
    if (body.handle) {
      handleInputs.push(body.handle);
    }
    if (handleInputs.length > 0) {
      const resolved = await resolveAccountsByHandles(client, handleInputs);
      targets.push(...resolved);
    }
    const uniqueTargets = [...new Set(targets)];
    if (uniqueTargets.length === 0) {
      throw new HttpError(400, 'TARGET_REQUIRED');
    }

    // Check authorization before insert so errors are crisp
    if (chan.my_role === 'guest') {
      throw new HttpError(403, 'FORBIDDEN');
    }
    if (chan.channel_type === 'private') {
      if (!isAdminRole(chan.my_role)) throw new HttpError(403, 'FORBIDDEN');
    } else if (chan.channel_type === 'group_dm') {
      if (!chan.my_role) throw new HttpError(403, 'FORBIDDEN');
    } else if (chan.channel_type === 'public') {
      const selfOnly = uniqueTargets.length === 1 && uniqueTargets[0] === actorId;
      if (!selfOnly && !chan.my_role) throw new HttpError(403, 'FORBIDDEN');
    }

    if (chan.channel_type === 'group_dm') {
      const { rows: [cntRow] } = await client.query(
        'SELECT count(*)::int AS cnt FROM mf_community.channel_member WHERE channel_id = $1',
        [channelId],
      );
      const { rows: [newCntRow] } = await client.query(
        `SELECT count(*)::int AS cnt FROM unnest($2::uuid[]) AS t(id)
         WHERE NOT EXISTS (
           SELECT 1 FROM mf_community.channel_member cm WHERE cm.channel_id = $1 AND cm.account_id = t.id
         )`,
        [channelId, uniqueTargets],
      );
      if (Number(cntRow.cnt) + Number(newCntRow.cnt) > 8) {
        throw new HttpError(400, 'GROUP_DM_MAX_8_MEMBERS');
      }
    }

    // Check safety_block & active account status via SECURITY DEFINER helper
    const { rows: activeRows } = await client.query(
      'SELECT unnest(mf_community.filter_active_account_ids($1::uuid[])) AS id',
      [uniqueTargets],
    );
    if (activeRows.length !== uniqueTargets.length) {
      throw new HttpError(404, 'ACCOUNT_NOT_FOUND');
    }
    const { rows: [blockRow] } = await client.query(
      `SELECT 1 FROM mf_profile.safety_block b
       WHERE (b.blocker_id = $1 AND b.blocked_id = ANY($2::uuid[]))
          OR (b.blocked_id = $1 AND b.blocker_id = ANY($2::uuid[]))
       LIMIT 1`,
      [actorId, uniqueTargets],
    );
    if (blockRow) {
      throw new HttpError(403, 'BLOCKED_USER');
    }

    const role = VALID_ROLES.has(body.role) && isAdminRole(chan.my_role) && body.role !== 'owner'
      ? body.role
      : 'member';

    await client.query(
      `INSERT INTO mf_community.channel_member (channel_id, account_id, role)
       SELECT $1, id, $3
       FROM pg_catalog.unnest($2::uuid[]) AS id
       ON CONFLICT (channel_id, account_id) DO NOTHING`,
      [channelId, uniqueTargets, role],
    );

    return [200, { invited: true, channelId, accountIds: uniqueTargets }];
  }

  if (route === 'channels/members/kick' && method === 'POST') {
    const channelId = asUuid(body.channelId, 'channel_id');
    const targetId = asUuid(body.accountId ?? actorId, 'account_id');
    const chan = await requireMember(client, channelId, actorId);
    if (chan.channel_type === 'dm') {
      throw new HttpError(403, 'DM_KICK_FORBIDDEN');
    }
    if (targetId !== actorId && !isAdminRole(chan.my_role)) {
      throw new HttpError(403, 'FORBIDDEN');
    }
    const { rowCount } = await client.query(
      'DELETE FROM mf_community.channel_member WHERE channel_id = $1 AND account_id = $2',
      [channelId, targetId],
    );
    if (rowCount === 0) throw new HttpError(404, 'MEMBER_NOT_FOUND');
    return [200, { removed: true, channelId, accountId: targetId }];
  }

  if (route === 'channels/members/role' && method === 'POST') {
    const channelId = asUuid(body.channelId, 'channel_id');
    const targetId = asUuid(body.accountId, 'account_id');
    const role = String(body.role || '').trim();
    if (!VALID_ROLES.has(role)) {
      throw new HttpError(400, 'INVALID_ROLE');
    }
    const chan = await requireMember(client, channelId, actorId);
    if (chan.channel_type === 'dm') {
      throw new HttpError(403, 'DM_ROLE_FORBIDDEN');
    }
    if (!isAdminRole(chan.my_role)) {
      throw new HttpError(403, 'FORBIDDEN');
    }
    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.channel_member
       SET role = $3
       WHERE channel_id = $1 AND account_id = $2
       RETURNING channel_id, account_id, role`,
      [channelId, targetId, role],
    );
    if (!updated) throw new HttpError(404, 'MEMBER_NOT_FOUND');
    return [200, { member: { channelId: updated.channel_id, accountId: updated.account_id, role: updated.role } }];
  }

  if (route === 'channels/read' && method === 'POST') {
    const channelId = asUuid(body.channelId, 'channel_id');
    await requireMember(client, channelId, actorId);
    let targetSeq;
    if (body.lastReadSeq !== undefined && body.lastReadSeq !== null) {
      const n = Number(body.lastReadSeq);
      if (!Number.isInteger(n) || n < 0) throw new HttpError(400, 'INVALID_SEQ');
      targetSeq = n;
    } else {
      const { rows: [maxRow] } = await client.query(
        'SELECT COALESCE(max(seq), 0) AS max_seq FROM mf_community.channel_post WHERE channel_id = $1',
        [channelId],
      );
      targetSeq = Number(maxRow?.max_seq ?? 0);
    }
    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.channel_member
       SET last_read_seq = GREATEST(last_read_seq, $3)
       WHERE channel_id = $1 AND account_id = $2
       RETURNING last_read_seq`,
      [channelId, actorId, targetSeq],
    );
    return [200, { channelId, lastReadSeq: Number(updated?.last_read_seq ?? targetSeq) }];
  }

  if (route === 'channels/typing' && method === 'POST') {
    const channelId = asUuid(body.channelId, 'channel_id');
    const rootPostId = body.rootPostId ? asUuid(body.rootPostId, 'root_post_id') : null;
    const isTyping = body.isTyping !== false;
    await client.query(
      'SELECT mf_community.emit_typing_indicator($1, $2, $3, $4)',
      [channelId, actorId, rootPostId, isTyping],
    );
    return [200, { ok: true, channelId, rootPostId, isTyping }];
  }

  // ── 3. Sidebar Categories ───────────────────────────────────────────────────
  if (route === 'categories' && method === 'GET') {
    const { rows } = await client.query(
      `SELECT * FROM mf_community.sidebar_category
       WHERE account_id = $1
       ORDER BY sort_order ASC, created_at ASC`,
      [actorId],
    );
    return [200, { categories: rows.map(formatCategoryRow) }];
  }

  if (route === 'categories/upsert' && method === 'POST') {
    const id = body.id ? asUuid(body.id, 'category_id') : null;
    const displayName = String(body.displayName || '').trim();
    if (displayName.length < 1 || displayName.length > 64) {
      throw new HttpError(400, 'INVALID_DISPLAY_NAME');
    }
    const sortOrder = body.sortOrder !== undefined ? Number(body.sortOrder) : 0;
    if (!isPgInt32(sortOrder)) throw new HttpError(400, 'INVALID_SORT_ORDER');

    let channelIds = [];
    if (body.channelIds !== undefined) {
      if (!Array.isArray(body.channelIds)) throw new HttpError(400, 'INVALID_CHANNEL_IDS');
      channelIds = [...new Set(body.channelIds.map(c => asUuid(c, 'channel_id')))];
      if (channelIds.length > 0) {
        const { rows: visibleRows } = await client.query(
          'SELECT id FROM mf_community.workspace_channel WHERE id = ANY($1::uuid[])',
          [channelIds],
        );
        if (visibleRows.length !== channelIds.length) {
          throw new HttpError(403, 'FORBIDDEN');
        }
      }
    }

    if (id) {
      const { rows: [existing] } = await client.query(
        'SELECT * FROM mf_community.sidebar_category WHERE id = $1 AND account_id = $2',
        [id, actorId],
      );
      if (!existing) throw new HttpError(404, 'CATEGORY_NOT_FOUND');
      const finalChannels = body.channelIds !== undefined ? channelIds : existing.channel_ids;
      const { rows: [updated] } = await client.query(
        `UPDATE mf_community.sidebar_category
         SET display_name = $2, sort_order = $3, channel_ids = $4
         WHERE id = $1 AND account_id = $5
         RETURNING *`,
        [id, displayName, sortOrder, finalChannels, actorId],
      );
      return [200, { category: formatCategoryRow(updated) }];
    }

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.sidebar_category (account_id, display_name, sort_order, channel_ids)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [actorId, displayName, sortOrder, channelIds],
    );
    return [201, { category: formatCategoryRow(created) }];
  }

  if (route === 'categories/order' && method === 'POST') {
    if (!Array.isArray(body.categoryIds)) throw new HttpError(400, 'INVALID_CATEGORY_IDS');
    const ids = body.categoryIds.map(id => asUuid(id, 'category_id'));
    if (ids.length > 0) {
      await client.query(
        `UPDATE mf_community.sidebar_category AS sc
         SET sort_order = u.ord::int - 1
         FROM pg_catalog.unnest($1::uuid[]) WITH ORDINALITY AS u(id, ord)
         WHERE sc.id = u.id AND sc.account_id = $2`,
        [ids, actorId],
      );
    }
    const { rows } = await client.query(
      'SELECT * FROM mf_community.sidebar_category WHERE account_id = $1 ORDER BY sort_order ASC, created_at ASC',
      [actorId],
    );
    return [200, { categories: rows.map(formatCategoryRow) }];
  }

  if (route === 'categories/delete' && method === 'POST') {
    const categoryId = asUuid(body.categoryId ?? body.id, 'category_id');
    const { rowCount } = await client.query(
      'DELETE FROM mf_community.sidebar_category WHERE id = $1 AND account_id = $2',
      [categoryId, actorId],
    );
    if (rowCount === 0) throw new HttpError(404, 'CATEGORY_NOT_FOUND');
    return [200, { deleted: true, categoryId }];
  }

  // ── 4. Channel Join Requests ────────────────────────────────────────────────
  if (route === 'join-requests' && method === 'GET') {
    const rawChanId = params.get('channelId');
    const channelId = rawChanId ? asUuid(rawChanId, 'channel_id') : null;
    const { rows } = await client.query(
      `SELECT
         jr.*,
         psp.handle AS requester_handle,
         psp.stage_name AS requester_stage_name
       FROM mf_community.channel_join_request jr
       LEFT JOIN mf_profile.public_search_profiles psp ON psp.account_id = jr.requester_id
       WHERE ($1::uuid IS NULL OR jr.channel_id = $1)
       ORDER BY jr.created_at DESC`,
      [channelId],
    );
    return [200, {
      joinRequests: rows.map(r => ({
        id: r.id,
        channelId: r.channel_id,
        requesterId: r.requester_id,
        requesterHandle: r.requester_handle ?? null,
        requesterStageName: r.requester_stage_name ?? null,
        note: r.note ?? '',
        status: r.status,
        decidedBy: r.decided_by ?? null,
        createdAt: r.created_at,
      })),
    }];
  }

  if (route === 'join-requests/create' && method === 'POST') {
    const channelId = asUuid(body.channelId, 'channel_id');
    const chan = await getChannelAndRole(client, channelId, actorId);
    if (chan.channel_type !== 'private' || !chan.discoverable) {
      throw new HttpError(400, 'CHANNEL_NOT_DISCOVERABLE');
    }
    if (chan.archived_at) throw new HttpError(400, 'CHANNEL_ARCHIVED');
    if (chan.my_role) throw new HttpError(409, 'ALREADY_MEMBER');
    const note = String(body.note || '').trim().slice(0, 300);

    const { rows: [existing] } = await client.query(
      'SELECT * FROM mf_community.channel_join_request WHERE channel_id = $1 AND requester_id = $2',
      [channelId, actorId],
    );
    if (existing) {
      throw new HttpError(409, 'JOIN_REQUEST_EXISTS');
    }

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.channel_join_request (channel_id, requester_id, note)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [channelId, actorId, note],
    );
    return [201, {
      joinRequest: {
        id: created.id,
        channelId: created.channel_id,
        requesterId: created.requester_id,
        note: created.note,
        status: created.status,
        decidedBy: created.decided_by ?? null,
        createdAt: created.created_at,
      },
    }];
  }

  if (route === 'join-requests/decide' && method === 'POST') {
    const requestId = asUuid(body.requestId, 'request_id');
    const decision = String(body.decision ?? body.status ?? '').trim().toUpperCase();
    if (decision !== 'APPROVED' && decision !== 'DECLINED') {
      throw new HttpError(400, 'INVALID_DECISION');
    }
    const { rows: [reqInitial] } = await client.query(
      'SELECT * FROM mf_community.channel_join_request WHERE id = $1',
      [requestId],
    );
    if (!reqInitial) throw new HttpError(404, 'JOIN_REQUEST_NOT_FOUND');

    const { rows: [adminCheck] } = await client.query(
      'SELECT mf_community.is_channel_admin($1, $2) AS ok',
      [reqInitial.channel_id, actorId],
    );
    if (!adminCheck?.ok) throw new HttpError(403, 'FORBIDDEN');

    const { rows: [reqRow] } = await client.query(
      'SELECT * FROM mf_community.channel_join_request WHERE id = $1 FOR UPDATE',
      [requestId],
    );
    if (!reqRow) throw new HttpError(404, 'JOIN_REQUEST_NOT_FOUND');
    if (reqRow.status !== 'PENDING') throw new HttpError(409, 'JOIN_REQUEST_ALREADY_DECIDED');

    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.channel_join_request
       SET status = $2, decided_by = $3
       WHERE id = $1
       RETURNING *`,
      [requestId, decision, actorId],
    );
    if (decision === 'APPROVED') {
      await client.query(
        `INSERT INTO mf_community.channel_member (channel_id, account_id, role)
         VALUES ($1, $2, 'member')
         ON CONFLICT (channel_id, account_id) DO NOTHING`,
        [reqRow.channel_id, reqRow.requester_id],
      );
    }
    return [200, {
      joinRequest: {
        id: updated.id,
        channelId: updated.channel_id,
        requesterId: updated.requester_id,
        note: updated.note,
        status: updated.status,
        decidedBy: updated.decided_by,
        createdAt: updated.created_at,
      },
    }];
  }

  if (route === 'join-requests/withdraw' && method === 'POST') {
    const requestId = asUuid(body.requestId, 'request_id');
    const { rowCount } = await client.query(
      `DELETE FROM mf_community.channel_join_request
       WHERE id = $1 AND requester_id = $2 AND status = 'PENDING'`,
      [requestId, actorId],
    );
    if (rowCount === 0) throw new HttpError(404, 'JOIN_REQUEST_NOT_FOUND');
    return [200, { withdrawn: true, requestId }];
  }

  // ── 5. Channel Bookmarks ────────────────────────────────────────────────────
  if (route === 'bookmarks' && method === 'GET') {
    const channelId = asUuid(params.get('channelId'), 'channel_id');
    await requireMember(client, channelId, actorId);
    const { rows } = await client.query(
      `SELECT * FROM mf_community.channel_bookmark
       WHERE channel_id = $1
       ORDER BY sort_order ASC, created_at ASC`,
      [channelId],
    );
    return [200, { bookmarks: rows.map(formatBookmarkRow) }];
  }

  if (route === 'bookmarks/upsert' && method === 'POST') {
    const channelId = asUuid(body.channelId, 'channel_id');
    const chan = await requireMember(client, channelId, actorId);
    if (chan.my_role === 'guest') throw new HttpError(403, 'GUEST_FORBIDDEN');
    const displayName = String(body.displayName || '').trim();
    if (displayName.length < 1 || displayName.length > 80) {
      throw new HttpError(400, 'INVALID_DISPLAY_NAME');
    }
    const url = validateBookmarkUrl(body.url);
    const emoji = String(body.emoji || '').trim().slice(0, 32);
    const bookmarkType = body.bookmarkType === 'post' ? 'post' : 'link';
    const sortOrder = body.sortOrder !== undefined ? Number(body.sortOrder) : 0;
    if (!isPgInt32(sortOrder)) throw new HttpError(400, 'INVALID_SORT_ORDER');

    if (body.id) {
      const bmId = asUuid(body.id, 'bookmark_id');
      const { rows: [updated] } = await client.query(
        `UPDATE mf_community.channel_bookmark
         SET display_name = $3, url = $4, emoji = $5, sort_order = $6, bookmark_type = $7, updated_at = pg_catalog.clock_timestamp()
         WHERE id = $1 AND channel_id = $2
         RETURNING *`,
        [bmId, channelId, displayName, url, emoji, sortOrder, bookmarkType],
      );
      if (!updated) throw new HttpError(404, 'BOOKMARK_NOT_FOUND');
      return [200, { bookmark: formatBookmarkRow(updated) }];
    }

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.channel_bookmark (channel_id, display_name, url, emoji, sort_order, bookmark_type, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [channelId, displayName, url, emoji, sortOrder, bookmarkType, actorId],
    );
    return [201, { bookmark: formatBookmarkRow(created) }];
  }

  if (route === 'bookmarks/reorder' && method === 'POST') {
    const channelId = asUuid(body.channelId, 'channel_id');
    const chan = await requireMember(client, channelId, actorId);
    if (chan.my_role === 'guest') throw new HttpError(403, 'GUEST_FORBIDDEN');
    if (!Array.isArray(body.bookmarkIds)) throw new HttpError(400, 'INVALID_BOOKMARK_IDS');
    const ids = body.bookmarkIds.map(id => asUuid(id, 'bookmark_id'));
    if (ids.length > 0) {
      await client.query(
        `UPDATE mf_community.channel_bookmark AS cb
         SET sort_order = u.ord::int - 1,
             updated_at = pg_catalog.clock_timestamp()
         FROM pg_catalog.unnest($1::uuid[]) WITH ORDINALITY AS u(id, ord)
         WHERE cb.id = u.id AND cb.channel_id = $2`,
        [ids, channelId],
      );
    }
    const { rows } = await client.query(
      'SELECT * FROM mf_community.channel_bookmark WHERE channel_id = $1 ORDER BY sort_order ASC, created_at ASC',
      [channelId],
    );
    return [200, { bookmarks: rows.map(formatBookmarkRow) }];
  }

  if (route === 'bookmarks/delete' && method === 'POST') {
    const bookmarkId = asUuid(body.bookmarkId ?? body.id, 'bookmark_id');
    const { rows: [bm] } = await client.query(
      'SELECT channel_id FROM mf_community.channel_bookmark WHERE id = $1',
      [bookmarkId],
    );
    if (!bm) throw new HttpError(404, 'BOOKMARK_NOT_FOUND');
    const chan = await requireMember(client, bm.channel_id, actorId);
    if (chan.my_role === 'guest') throw new HttpError(403, 'GUEST_FORBIDDEN');
    await client.query('DELETE FROM mf_community.channel_bookmark WHERE id = $1', [bookmarkId]);
    return [200, { deleted: true, bookmarkId }];
  }

  // ── 6. Channel Posts, Threads, Revisions, Pins, Ack, Burn-on-Read ───────────
  if (route === 'channels/posts' && method === 'GET') {
    const channelId = asUuid(params.get('channelId'), 'channel_id');
    await requireMember(client, channelId, actorId);
    const rootPostId = params.get('rootPostId') ? asUuid(params.get('rootPostId'), 'root_post_id') : null;
    const rawLimit = params.get('limit') ? Number.parseInt(params.get('limit'), 10) : 50;
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 50;
    const rawBefore = params.get('beforeSeq');
    const beforeSeq = rawBefore ? Number.parseInt(rawBefore, 10) : null;
    if (rawBefore && (!Number.isInteger(beforeSeq) || beforeSeq < 1)) {
      throw new HttpError(400, 'INVALID_BEFORE_SEQ');
    }

    const { rows } = await client.query(
      `WITH page AS (
         SELECT cp.*
         FROM mf_community.channel_post cp
         WHERE cp.channel_id = $1
           AND ($2::uuid IS NULL OR cp.root_post_id = $2)
           AND ($3::bigint IS NULL OR cp.seq < $3)
           AND cp.burned_at IS NULL
           AND (cp.burn_expires_at IS NULL OR cp.burn_expires_at > pg_catalog.clock_timestamp())
         ORDER BY cp.seq DESC
         LIMIT $4
       )
       SELECT
         p.*,
         psp.handle AS author_handle,
         psp.stage_name AS author_stage_name,
         (SELECT count(*)::int FROM mf_community.channel_post r WHERE r.root_post_id = p.id AND r.burned_at IS NULL) AS reply_count,
         COALESCE((
           SELECT pg_catalog.jsonb_agg(rx.obj ORDER BY rx.first_at ASC)
           FROM (
             SELECT
               pr.emoji_name,
               min(pr.created_at) AS first_at,
               pg_catalog.jsonb_build_object(
                 'emojiName', pr.emoji_name,
                 'count', count(*)::int,
                 'reactedByMe', bool_or(pr.account_id = $5),
                 'accountIds', pg_catalog.jsonb_agg(pr.account_id ORDER BY pr.created_at ASC)
               ) AS obj
             FROM mf_community.post_reaction pr
             WHERE pr.post_id = p.id
             GROUP BY pr.emoji_name
           ) rx
         ), '[]'::jsonb) AS reactions,
         COALESCE((
           SELECT pg_catalog.jsonb_agg(
             pg_catalog.jsonb_build_object('accountId', pa.account_id, 'acknowledgedAt', pa.acknowledged_at)
             ORDER BY pa.acknowledged_at ASC
           )
           FROM mf_community.post_acknowledgement pa
           WHERE pa.post_id = p.id
         ), '[]'::jsonb) AS acknowledgements,
         EXISTS (
           SELECT 1 FROM mf_community.post_acknowledgement pa
           WHERE pa.post_id = p.id AND pa.account_id = $5
         ) AS acknowledged_by_me,
         (
           SELECT pg_catalog.jsonb_build_object(
             'id', prm.id,
             'remindAt', prm.remind_at,
             'note', prm.note,
             'completedAt', prm.completed_at
           )
           FROM mf_community.post_reminder prm
           WHERE prm.post_id = p.id AND prm.account_id = $5
           ORDER BY prm.created_at DESC
           LIMIT 1
         ) AS my_reminder
       FROM page p
       LEFT JOIN mf_profile.public_search_profiles psp ON psp.account_id = p.author_id
       ORDER BY p.seq ASC`,
      [channelId, rootPostId, beforeSeq, limit, actorId],
    );

    const botSet = await loadBotAccountIdSet(client, rows.map(r => r.author_id));
    return [200, { posts: rows.map(r => formatPostRow({ ...r, author_is_bot: botSet.has(r.author_id) })) }];
  }

  if (route === 'channels/posts/create' && method === 'POST') {
    const channelId = asUuid(body.channelId, 'channel_id');
    const chan = await requireMember(client, channelId, actorId);
    if (chan.archived_at) throw new HttpError(400, 'CHANNEL_ARCHIVED');

    const text = String(body.body || '').trim();
    if (text.length < 1 || text.length > 16000) {
      throw new HttpError(400, 'INVALID_BODY');
    }
    const priority = body.priority ? String(body.priority).trim() : 'standard';
    if (!VALID_PRIORITIES.has(priority)) {
      throw new HttpError(400, 'INVALID_PRIORITY');
    }

    let rootPostId = body.rootPostId ? asUuid(body.rootPostId, 'root_post_id') : null;
    const replyToPostId = body.replyToPostId ? asUuid(body.replyToPostId, 'reply_to_post_id') : null;

    if (rootPostId) {
      const { rows: [root] } = await client.query(
        'SELECT id, channel_id, root_post_id, burned_at FROM mf_community.channel_post WHERE id = $1',
        [rootPostId],
      );
      if (!root) throw new HttpError(404, 'ROOT_POST_NOT_FOUND');
      if (root.channel_id !== channelId) throw new HttpError(400, 'CROSS_CHANNEL_THREAD_FORBIDDEN');
      if (root.burned_at) throw new HttpError(400, 'CANNOT_REPLY_TO_BURNED_POST');
      if (root.root_post_id) throw new HttpError(400, 'INVALID_ROOT_POST');
    }

    if (replyToPostId) {
      const { rows: [replyTarget] } = await client.query(
        'SELECT id, channel_id, root_post_id, burned_at FROM mf_community.channel_post WHERE id = $1',
        [replyToPostId],
      );
      if (!replyTarget) throw new HttpError(404, 'REPLY_TARGET_NOT_FOUND');
      if (replyTarget.channel_id !== channelId) throw new HttpError(400, 'CROSS_CHANNEL_REPLY_FORBIDDEN');
      if (replyTarget.burned_at) throw new HttpError(400, 'CANNOT_REPLY_TO_BURNED_POST');
      if (!rootPostId) {
        rootPostId = replyTarget.root_post_id ?? replyTarget.id;
      }
    }

    const burnOnRead = Boolean(body.burnOnRead);
    const burnTtlSeconds = body.burnTtlSeconds !== undefined ? Number(body.burnTtlSeconds) : 10;
    if (!Number.isInteger(burnTtlSeconds) || burnTtlSeconds < 1 || burnTtlSeconds > 300) {
      throw new HttpError(400, 'INVALID_BURN_TTL');
    }

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.channel_post (
         channel_id, author_id, root_post_id, reply_to_post_id,
         body, priority, is_ephemeral, burn_on_read, burn_ttl_seconds
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8)
       RETURNING *`,
      [channelId, actorId, rootPostId, replyToPostId, text, priority, burnOnRead, burnTtlSeconds],
    );

    return [201, { post: formatPostRow(created) }];
  }

  if (route === 'channels/posts/edit' && method === 'POST') {
    const postId = asUuid(body.postId, 'post_id');
    const text = String(body.body || '').trim();
    if (text.length < 1 || text.length > 16000) throw new HttpError(400, 'INVALID_BODY');

    const { rows: [post] } = await client.query(
      'SELECT * FROM mf_community.channel_post WHERE id = $1 FOR UPDATE',
      [postId],
    );
    if (!post) throw new HttpError(404, 'POST_NOT_FOUND');
    const chan = await requireMember(client, post.channel_id, actorId);
    if (chan.archived_at) throw new HttpError(400, 'CHANNEL_ARCHIVED');
    if (post.author_id !== actorId && !isAdminRole(chan.my_role)) {
      throw new HttpError(403, 'FORBIDDEN');
    }
    if (post.burn_on_read || post.is_ephemeral || post.burned_at) {
      throw new HttpError(400, 'CANNOT_EDIT_BURN_POST');
    }

    await client.query(
      `INSERT INTO mf_community.channel_post_revision (post_id, revision, editor_id, body)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (post_id, revision) DO NOTHING`,
      [postId, post.revision, actorId, post.body],
    );

    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.channel_post
       SET body = $2, revision = revision + 1, updated_at = pg_catalog.clock_timestamp()
       WHERE id = $1
       RETURNING *`,
      [postId, text],
    );
    return [200, { post: formatPostRow(updated) }];
  }

  if (route === 'channels/posts/revisions' && method === 'GET') {
    const postId = asUuid(params.get('postId'), 'post_id');
    const { rows: [post] } = await client.query(
      'SELECT id, channel_id, burn_on_read, is_ephemeral, burned_at FROM mf_community.channel_post WHERE id = $1',
      [postId],
    );
    if (!post) throw new HttpError(404, 'POST_NOT_FOUND');
    await requireMember(client, post.channel_id, actorId);
    if (post.burn_on_read || post.is_ephemeral || post.burned_at) {
      throw new HttpError(403, 'BURN_POST_REVISIONS_DENIED');
    }
    const { rows } = await client.query(
      `SELECT r.*, psp.handle AS editor_handle, psp.stage_name AS editor_stage_name
       FROM mf_community.channel_post_revision r
       LEFT JOIN mf_profile.public_search_profiles psp ON psp.account_id = r.editor_id
       WHERE r.post_id = $1
       ORDER BY r.revision DESC`,
      [postId],
    );
    return [200, {
      revisions: rows.map(r => ({
        id: r.id,
        postId: r.post_id,
        revision: Number(r.revision),
        editorId: r.editor_id,
        editorHandle: r.editor_handle ?? null,
        editorStageName: r.editor_stage_name ?? null,
        body: r.body,
        editedAt: r.edited_at,
      })),
    }];
  }

  if (route === 'channels/posts/restore' && method === 'POST') {
    const postId = asUuid(body.postId, 'post_id');
    const targetRev = Number(body.revision);
    if (!isPgInt32(targetRev) || targetRev < 1) throw new HttpError(400, 'INVALID_REVISION');

    const { rows: [post] } = await client.query(
      'SELECT * FROM mf_community.channel_post WHERE id = $1 FOR UPDATE',
      [postId],
    );
    if (!post) throw new HttpError(404, 'POST_NOT_FOUND');
    const chan = await requireMember(client, post.channel_id, actorId);
    if (chan.archived_at) throw new HttpError(409, 'CHANNEL_ARCHIVED');
    if (post.author_id !== actorId && !isAdminRole(chan.my_role)) {
      throw new HttpError(403, 'FORBIDDEN');
    }
    if (post.burn_on_read || post.is_ephemeral || post.burned_at) {
      throw new HttpError(400, 'CANNOT_RESTORE_BURN_POST');
    }

    const { rows: [revRow] } = await client.query(
      'SELECT * FROM mf_community.channel_post_revision WHERE post_id = $1 AND revision = $2',
      [postId, targetRev],
    );
    if (!revRow) throw new HttpError(404, 'REVISION_NOT_FOUND');

    await client.query(
      `INSERT INTO mf_community.channel_post_revision (post_id, revision, editor_id, body)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (post_id, revision) DO NOTHING`,
      [postId, post.revision, actorId, post.body],
    );

    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.channel_post
       SET body = $2, revision = revision + 1, updated_at = pg_catalog.clock_timestamp()
       WHERE id = $1
       RETURNING *`,
      [postId, revRow.body],
    );
    return [200, { post: formatPostRow(updated) }];
  }

  if (route === 'channels/posts/pin' && method === 'POST') {
    const postId = asUuid(body.postId, 'post_id');
    const pinned = Boolean(body.pinned);
    const { rows: [post] } = await client.query(
      'SELECT * FROM mf_community.channel_post WHERE id = $1 FOR UPDATE',
      [postId],
    );
    if (!post) throw new HttpError(404, 'POST_NOT_FOUND');
    const chan = await requireMember(client, post.channel_id, actorId);
    if (chan.archived_at) throw new HttpError(409, 'CHANNEL_ARCHIVED');
    const isDm = chan.channel_type === 'dm' || chan.channel_type === 'group_dm';
    if (!isDm && !isAdminRole(chan.my_role)) {
      throw new HttpError(403, 'FORBIDDEN');
    }
    if (post.burned_at) throw new HttpError(400, 'POST_BURNED');

    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.channel_post
       SET is_pinned = $2::boolean,
           pinned_at = CASE WHEN $2::boolean THEN pg_catalog.clock_timestamp() ELSE NULL END,
           pinned_by = CASE WHEN $2::boolean THEN $3::uuid ELSE NULL END,
           updated_at = pg_catalog.clock_timestamp()
       WHERE id = $1
       RETURNING *`,
      [postId, pinned, actorId],
    );
    return [200, { post: formatPostRow(updated) }];
  }

  if (route === 'channels/posts/priority' && method === 'POST') {
    const postId = asUuid(body.postId, 'post_id');
    const priority = String(body.priority || '').trim();
    if (!VALID_PRIORITIES.has(priority)) throw new HttpError(400, 'INVALID_PRIORITY');

    const { rows: [post] } = await client.query(
      'SELECT * FROM mf_community.channel_post WHERE id = $1 FOR UPDATE',
      [postId],
    );
    if (!post) throw new HttpError(404, 'POST_NOT_FOUND');
    const chan = await requireMember(client, post.channel_id, actorId);
    if (chan.archived_at) throw new HttpError(409, 'CHANNEL_ARCHIVED');
    if (post.author_id !== actorId && !isAdminRole(chan.my_role)) {
      throw new HttpError(403, 'FORBIDDEN');
    }
    if (post.burned_at) throw new HttpError(400, 'POST_BURNED');

    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.channel_post
       SET priority = $2, updated_at = pg_catalog.clock_timestamp()
       WHERE id = $1
       RETURNING *`,
      [postId, priority],
    );
    return [200, { post: formatPostRow(updated) }];
  }

  if (route === 'channels/posts/acknowledge' && method === 'POST') {
    const postId = asUuid(body.postId, 'post_id');
    const { rows: [post] } = await client.query(
      'SELECT id, channel_id, burned_at FROM mf_community.channel_post WHERE id = $1',
      [postId],
    );
    if (!post) throw new HttpError(404, 'POST_NOT_FOUND');
    const chan = await requireMember(client, post.channel_id, actorId);
    if (chan.archived_at) throw new HttpError(409, 'CHANNEL_ARCHIVED');
    if (post.burned_at) throw new HttpError(400, 'POST_BURNED');

    let acknowledged;
    if (body.acknowledged === false) {
      await client.query(
        'DELETE FROM mf_community.post_acknowledgement WHERE post_id = $1 AND account_id = $2',
        [postId, actorId],
      );
      acknowledged = false;
    } else if (body.acknowledged === true) {
      await client.query(
        'INSERT INTO mf_community.post_acknowledgement (post_id, account_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [postId, actorId],
      );
      acknowledged = true;
    } else {
      const { rowCount } = await client.query(
        'DELETE FROM mf_community.post_acknowledgement WHERE post_id = $1 AND account_id = $2',
        [postId, actorId],
      );
      if (rowCount > 0) {
        acknowledged = false;
      } else {
        await client.query(
          'INSERT INTO mf_community.post_acknowledgement (post_id, account_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [postId, actorId],
        );
        acknowledged = true;
      }
    }

    const { rows: [cntRow] } = await client.query(
      'SELECT count(*)::int AS cnt FROM mf_community.post_acknowledgement WHERE post_id = $1',
      [postId],
    );
    return [200, { postId, acknowledged, acknowledgementCount: Number(cntRow?.cnt ?? 0) }];
  }

  if (route === 'channels/posts/reveal' && method === 'POST') {
    const postId = asUuid(body.postId, 'post_id');
    const { rows: [row] } = await client.query(
      'SELECT mf_community.reveal_burn_post($1, $2) AS res',
      [postId, actorId],
    );
    const res = row?.res;
    if (res && res.burned === false && res.burnExpiresAt) {
      const ttlMs = Math.max(0, new Date(res.burnExpiresAt).getTime() - Date.now());
      burnTimerHook(pool, postId, ttlMs);
    }
    return [200, res];
  }

  if (route === 'channels/posts/burn' && method === 'POST') {
    const postId = asUuid(body.postId, 'post_id');
    const { rows: [post] } = await client.query(
      'SELECT id, channel_id, burn_on_read, is_ephemeral FROM mf_community.channel_post WHERE id = $1',
      [postId],
    );
    if (!post) {
      const { rowCount } = await client.query(
        'SELECT 1 FROM mf_community.burn_audit_event WHERE post_id = $1 LIMIT 1',
        [postId],
      );
      if (rowCount > 0) return [200, { burned: true, alreadyBurned: true, postId }];
      throw new HttpError(404, 'POST_NOT_FOUND');
    }
    await requireMember(client, post.channel_id, actorId);
    if (!post.burn_on_read && !post.is_ephemeral) {
      throw new HttpError(400, 'POST_NOT_BURN_ON_READ');
    }
    const { rows: [burnedRow] } = await client.query(
      'SELECT mf_community.burn_ephemeral_post($1, $2) AS burned',
      [postId, actorId],
    );
    return [200, { burned: Boolean(burnedRow?.burned), postId }];
  }

  if (route === 'channels/posts/burn-audit' && method === 'GET') {
    const postId = asUuid(params.get('postId'), 'post_id');
    const { rows: [post] } = await client.query(
      'SELECT id, channel_id FROM mf_community.channel_post WHERE id = $1',
      [postId],
    );
    if (post) {
      await requireMember(client, post.channel_id, actorId);
    }
    const { rows } = await client.query(
      `SELECT id, post_id, actor_id, action, occurred_at
       FROM mf_community.burn_audit_event
       WHERE post_id = $1
       ORDER BY occurred_at ASC, id ASC`,
      [postId],
    );
    if (!post && rows.length === 0) {
      throw new HttpError(404, 'POST_NOT_FOUND');
    }
    return [200, {
      postId,
      events: rows.map(r => ({
        id: Number(r.id),
        postId: r.post_id,
        actorId: r.actor_id,
        action: r.action,
        occurredAt: r.occurred_at,
      })),
    }];
  }

  // ── 7. Custom Emojis & Reactions ────────────────────────────────────────────
  if (route === 'emojis' && method === 'GET') {
    const { rows } = await client.query(
      'SELECT * FROM mf_community.custom_emoji ORDER BY created_at ASC, name ASC LIMIT 500',
    );
    return [200, { emojis: rows.map(formatEmojiRow) }];
  }

  if (route === 'emojis/create' && method === 'POST') {
    const name = String(body.name || '').trim().toLowerCase();
    if (!EMOJI_NAME_RE.test(name)) {
      throw new HttpError(400, 'INVALID_EMOJI_NAME');
    }
    const glyph = body.glyph !== undefined && body.glyph !== null ? String(body.glyph).trim().slice(0, 32) : '';
    const rawDataUrl = body.imageDataUrl !== undefined && body.imageDataUrl !== null ? String(body.imageDataUrl).trim() : '';

    let mediaSha256;
    let imageDataUrl = null;
    if (rawDataUrl) {
      const parsedPng = parsePngDataUrl(rawDataUrl, body.mediaSha256);
      mediaSha256 = parsedPng.mediaSha256;
      imageDataUrl = parsedPng.imageDataUrl;
    } else {
      if (!glyph) throw new HttpError(400, 'EMOJI_GLYPH_OR_IMAGE_REQUIRED');
      mediaSha256 = createHash('sha256').update(`glyph:${name}:${glyph}`).digest('hex');
      if (body.mediaSha256 !== undefined && body.mediaSha256 !== null && String(body.mediaSha256).trim() !== '') {
        const cleanExpected = String(body.mediaSha256).trim().toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(cleanExpected)) throw new HttpError(400, 'INVALID_MEDIA_SHA256');
        mediaSha256 = cleanExpected;
      }
    }

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.custom_emoji (name, creator_id, media_sha256, glyph, image_data_url)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [name, actorId, mediaSha256, glyph, imageDataUrl],
    );
    return [201, { emoji: formatEmojiRow(created) }];
  }

  if (route === 'emojis/delete' && method === 'POST') {
    const emojiId = asUuid(body.emojiId ?? body.id, 'emoji_id');
    const { rows: [existing] } = await client.query(
      'SELECT id, creator_id FROM mf_community.custom_emoji WHERE id = $1',
      [emojiId],
    );
    if (!existing) throw new HttpError(404, 'EMOJI_NOT_FOUND');
    if (existing.creator_id !== actorId) throw new HttpError(403, 'FORBIDDEN');
    await client.query('DELETE FROM mf_community.custom_emoji WHERE id = $1 AND creator_id = $2', [emojiId, actorId]);
    return [200, { deleted: true, emojiId }];
  }

  if (route === 'reactions/toggle' && method === 'POST') {
    const postId = asUuid(body.postId, 'post_id');
    const emojiName = String(body.emojiName || '').trim();
    if (!emojiName || (!REACTION_NAME_RE.test(emojiName) && emojiName.length > 32)) {
      throw new HttpError(400, 'INVALID_EMOJI_NAME');
    }
    const { rows: [post] } = await client.query(
      'SELECT id, channel_id, burned_at FROM mf_community.channel_post WHERE id = $1',
      [postId],
    );
    if (!post) throw new HttpError(404, 'POST_NOT_FOUND');
    const chan = await requireMember(client, post.channel_id, actorId);
    if (chan.archived_at) throw new HttpError(409, 'CHANNEL_ARCHIVED');
    if (post.burned_at) throw new HttpError(400, 'POST_BURNED');

    const { rowCount } = await client.query(
      'DELETE FROM mf_community.post_reaction WHERE post_id = $1 AND account_id = $2 AND emoji_name = $3',
      [postId, actorId, emojiName],
    );
    if (rowCount > 0) {
      return [200, { postId, emojiName, active: false }];
    }
    await client.query(
      'INSERT INTO mf_community.post_reaction (post_id, account_id, emoji_name) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [postId, actorId, emojiName],
    );
    return [200, { postId, emojiName, active: true }];
  }

  // ── 8. Server Drafts (with connectionId echo suppression) ────────────────────
  if (route === 'drafts' && method === 'GET') {
    const rawScope = params.get('scope');
    const scope = rawScope ? String(rawScope).trim() : null;
    if (scope && !VALID_DRAFT_SCOPES.has(scope)) throw new HttpError(400, 'INVALID_SCOPE');
    const rawTarget = params.get('targetId');
    const targetId = rawTarget ? asUuid(rawTarget, 'target_id') : null;

    const { rows } = await client.query(
      `SELECT * FROM mf_community.server_draft
       WHERE owner_id = $1
         AND ($2::text IS NULL OR scope = $2)
         AND ($3::uuid IS NULL OR target_id = $3)
       ORDER BY updated_at DESC`,
      [actorId, scope, targetId],
    );
    return [200, { drafts: rows.map(formatDraftRow) }];
  }

  if (route === 'drafts/upsert' && method === 'POST') {
    const scope = String(body.scope || '').trim();
    if (!VALID_DRAFT_SCOPES.has(scope)) throw new HttpError(400, 'INVALID_SCOPE');
    const targetId = body.targetId ? asUuid(body.targetId, 'target_id') : null;
    const rootPostId = body.rootPostId ? asUuid(body.rootPostId, 'root_post_id') : null;
    if (!body.payload || typeof body.payload !== 'object' || Array.isArray(body.payload)) {
      throw new HttpError(400, 'INVALID_PAYLOAD');
    }
    const payloadJson = JSON.stringify(body.payload);
    if (payloadJson.length > 32768) throw new HttpError(400, 'PAYLOAD_TOO_LARGE');

    const { rows: [existing] } = await client.query(
      `SELECT * FROM mf_community.server_draft
       WHERE owner_id = $1
         AND scope = $2
         AND target_id IS NOT DISTINCT FROM $3
         AND root_post_id IS NOT DISTINCT FROM $4
       FOR UPDATE`,
      [actorId, scope, targetId, rootPostId],
    );

    if (body.expectedVersion !== undefined && body.expectedVersion !== null) {
      const exp = Number(body.expectedVersion);
      if (!isPgInt32(exp) || exp < 1) throw new HttpError(400, 'INVALID_VERSION');
      if (existing && Number(existing.version) !== exp) {
        throw new HttpError(409, 'DRAFT_VERSION_CONFLICT', { currentVersion: Number(existing.version) });
      }
    }

    if (existing) {
      const { rows: [updated] } = await client.query(
        `UPDATE mf_community.server_draft
         SET payload = $2::jsonb,
             version = version + 1,
             connection_id = $3,
             updated_at = pg_catalog.clock_timestamp()
         WHERE id = $1
         RETURNING *`,
        [existing.id, payloadJson, connectionId],
      );
      return [200, { draft: formatDraftRow(updated) }];
    }

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.server_draft (owner_id, scope, target_id, root_post_id, payload, version, connection_id)
       VALUES ($1, $2, $3, $4, $5::jsonb, 1, $6)
       RETURNING *`,
      [actorId, scope, targetId, rootPostId, payloadJson, connectionId],
    );
    return [200, { draft: formatDraftRow(created) }];
  }

  if (route === 'drafts/delete' && method === 'POST') {
    const scope = String(body.scope || '').trim();
    if (!VALID_DRAFT_SCOPES.has(scope)) throw new HttpError(400, 'INVALID_SCOPE');
    const targetId = body.targetId ? asUuid(body.targetId, 'target_id') : null;
    const rootPostId = body.rootPostId ? asUuid(body.rootPostId, 'root_post_id') : null;
    const { rowCount } = await client.query(
      `DELETE FROM mf_community.server_draft
       WHERE owner_id = $1
         AND scope = $2
         AND target_id IS NOT DISTINCT FROM $3
         AND root_post_id IS NOT DISTINCT FROM $4`,
      [actorId, scope, targetId, rootPostId],
    );
    return [200, { deleted: rowCount > 0 }];
  }

  // ── 9. Scheduled Posts ──────────────────────────────────────────────────────
  if (route === 'scheduled-posts' && method === 'GET') {
    const rawChanId = params.get('channelId');
    const channelId = rawChanId ? asUuid(rawChanId, 'channel_id') : null;
    const rawStatus = params.get('status');
    const status = rawStatus ? String(rawStatus).trim().toUpperCase() : null;
    if (status && !['SCHEDULED', 'SENT', 'CANCELLED', 'FAILED'].includes(status)) {
      throw new HttpError(400, 'INVALID_STATUS');
    }
    const { rows } = await client.query(
      `SELECT * FROM mf_community.scheduled_post
       WHERE owner_id = $1
         AND ($2::uuid IS NULL OR channel_id = $2)
         AND ($3::text IS NULL OR status = $3)
       ORDER BY scheduled_at ASC, created_at DESC`,
      [actorId, channelId, status],
    );
    return [200, { scheduledPosts: rows.map(formatScheduledPostRow) }];
  }

  if (route === 'scheduled-posts/create' && method === 'POST') {
    if (!body.channelId) throw new HttpError(400, 'CHANNEL_REQUIRED');
    const channelId = asUuid(body.channelId, 'channel_id');
    const chan = await requireMember(client, channelId, actorId);
    if (chan.archived_at) throw new HttpError(400, 'CHANNEL_ARCHIVED');

    const text = String(body.body || '').trim();
    if (text.length < 1 || text.length > 16000) throw new HttpError(400, 'INVALID_BODY');

    const scheduledAtMs = Date.parse(String(body.scheduledAt || ''));
    if (!Number.isFinite(scheduledAtMs)) throw new HttpError(400, 'INVALID_SCHEDULED_AT');
    const scheduledAtIso = new Date(scheduledAtMs).toISOString();

    const recurrenceRule = body.recurrenceRule ? String(body.recurrenceRule).trim().toLowerCase() : null;
    if (recurrenceRule && !VALID_RECURRENCE.has(recurrenceRule)) {
      throw new HttpError(400, 'INVALID_RECURRENCE_RULE');
    }

    const priority = body.priority ? String(body.priority).trim() : 'standard';
    if (!VALID_PRIORITIES.has(priority)) throw new HttpError(400, 'INVALID_PRIORITY');

    let rootPostId = body.rootPostId ? asUuid(body.rootPostId, 'root_post_id') : null;
    if (rootPostId) {
      const { rows: [root] } = await client.query(
        'SELECT id, channel_id, burned_at FROM mf_community.channel_post WHERE id = $1',
        [rootPostId],
      );
      if (!root) throw new HttpError(404, 'ROOT_POST_NOT_FOUND');
      if (root.channel_id !== channelId) throw new HttpError(400, 'CROSS_CHANNEL_THREAD_FORBIDDEN');
      if (root.burned_at) throw new HttpError(400, 'CANNOT_REPLY_TO_BURNED_POST');
    }

    const payload = {
      body: text,
      priority,
      ...(rootPostId ? { rootPostId } : {}),
    };

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.scheduled_post (owner_id, channel_id, payload, scheduled_at, recurrence_rule, status)
       VALUES ($1, $2, $3::jsonb, $4, $5, 'SCHEDULED')
       RETURNING *`,
      [actorId, channelId, JSON.stringify(payload), scheduledAtIso, recurrenceRule],
    );
    return [201, { scheduledPost: formatScheduledPostRow(created) }];
  }

  if (route === 'scheduled-posts/cancel' && method === 'POST') {
    const scheduledPostId = asUuid(body.scheduledPostId ?? body.id, 'scheduled_post_id');
    const { rows: [existing] } = await client.query(
      'SELECT * FROM mf_community.scheduled_post WHERE id = $1 AND owner_id = $2 FOR UPDATE',
      [scheduledPostId, actorId],
    );
    if (!existing) throw new HttpError(404, 'SCHEDULED_POST_NOT_FOUND');
    if (existing.status !== 'SCHEDULED') throw new HttpError(409, 'SCHEDULED_POST_NOT_PENDING');

    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.scheduled_post
       SET status = 'CANCELLED', lease_until = NULL, updated_at = pg_catalog.clock_timestamp()
       WHERE id = $1 AND owner_id = $2
       RETURNING *`,
      [scheduledPostId, actorId],
    );
    return [200, { scheduledPost: formatScheduledPostRow(updated) }];
  }

  // ── 10. Post Reminders ──────────────────────────────────────────────────────
  if (route === 'reminders' && method === 'GET') {
    const inc = params.get('includeCompleted');
    const includeCompleted = inc === 'true' || inc === '1';
    const { rows } = await client.query(
      `SELECT * FROM mf_community.post_reminder
       WHERE account_id = $1
         AND ($2::boolean OR completed_at IS NULL)
       ORDER BY remind_at ASC, created_at DESC`,
      [actorId, includeCompleted],
    );
    return [200, { reminders: rows.map(formatReminderRow) }];
  }

  if (route === 'reminders/create' && method === 'POST') {
    const postId = asUuid(body.postId, 'post_id');
    const remindAtMs = Date.parse(String(body.remindAt || ''));
    if (!Number.isFinite(remindAtMs)) throw new HttpError(400, 'INVALID_REMIND_AT');
    const note = String(body.note || '').trim().slice(0, 300);

    const { rows: [post] } = await client.query(
      'SELECT id, channel_id, burned_at FROM mf_community.channel_post WHERE id = $1',
      [postId],
    );
    if (!post) throw new HttpError(404, 'POST_NOT_FOUND');
    await requireMember(client, post.channel_id, actorId);
    if (post.burned_at) throw new HttpError(400, 'POST_BURNED');

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.post_reminder (account_id, post_id, remind_at, note)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [actorId, postId, new Date(remindAtMs).toISOString(), note],
    );
    return [201, { reminder: formatReminderRow(created) }];
  }

  if (route === 'reminders/complete' && method === 'POST') {
    const reminderId = asUuid(body.reminderId ?? body.id, 'reminder_id');
    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.post_reminder
       SET completed_at = pg_catalog.clock_timestamp()
       WHERE id = $1 AND account_id = $2 AND completed_at IS NULL
       RETURNING *`,
      [reminderId, actorId],
    );
    if (!updated) throw new HttpError(404, 'REMINDER_NOT_FOUND');
    return [200, { reminder: formatReminderRow(updated) }];
  }

  return [404, { error: 'NOT_FOUND' }];
}
